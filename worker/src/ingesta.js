import 'dotenv/config';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { XMLParser } from 'fast-xml-parser';
import { fetchSeguro, verificarRobotsTxt } from './security/ssrfGuard.js';
import {
  limpiarHtmlATexto,
  evaluarPiezaEditorial,
  jaccardArrays,
  calcularFuentesIndependientes
} from './editorial/filtrosCalidad.js';
import { generarComparacionBlindada } from './editorial/comparadorBlindado.js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false }, realtime: { transport: ws } }
);

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true
});

function extraerItemsRss(xmlObj) {
  const rssItems = xmlObj?.rss?.channel?.item;
  if (rssItems) return Array.isArray(rssItems) ? rssItems : [rssItems];
  const atomEntries = xmlObj?.feed?.entry;
  if (atomEntries) return Array.isArray(atomEntries) ? atomEntries : [atomEntries];
  return [];
}

function normalizarItem(item) {
  const titular = limpiarHtmlATexto(item.title?.['#text'] ?? item.title ?? '');
  const link = typeof item.link === 'string'
    ? item.link.trim()
    : (item.link?.['@_href'] || item.guid?.['#text'] || item.guid || '').trim();
  const rawDesc = item.description?.['#text'] ?? item.description ?? item.summary?.['#text'] ?? item.summary ?? '';
  const descripcion = limpiarHtmlATexto(rawDesc);
  const rawFecha = item.pubDate || item.published || item.updated || new Date().toISOString();
  const fecha = Number.isNaN(Date.parse(rawFecha)) ? new Date().toISOString() : new Date(rawFecha).toISOString();
  const rawCats = item.category ? (Array.isArray(item.category) ? item.category : [item.category]) : [];
  const categoriasRss = rawCats.map(c => limpiarHtmlATexto(c?.['#text'] ?? c ?? '')).filter(Boolean);
  return { titular, link, descripcion, fecha, categoriasRss };
}

async function obtenerArticulosHistoria(historiaId) {
  const { data: links, error } = await supabase
    .from('historia_contenidos')
    .select('contenido_id, contenidos(id, fuente_id, titular, extracto_publico, es_encuesta_electoral, shingles_hashes, publicado_en, fuentes(nombre, nivel_rigor, grupo_empresarial))')
    .eq('historia_id', historiaId);

  if (error) {
    console.warn(`[Clustering] Error leyendo artículos de historia ${historiaId}:`, error.message);
    return [];
  }

  return (links || []).filter(l => l.contenidos).map(l => ({
    ...l.contenidos,
    fuente_nombre: l.contenidos.fuentes.nombre,
    nivel_rigor: l.contenidos.fuentes.nivel_rigor,
    grupo_empresarial: l.contenidos.fuentes.grupo_empresarial
  }));
}

async function analizarYGuardarIA(historiaId, arts) {
  try {
    const analisis = await generarComparacionBlindada(arts);
    if (!analisis) return false;

    const { error: errTit } = await supabase
      .from('historias')
      .update({ titulo_neutral: analisis.titulo_neutral })
      .eq('id', historiaId);
    if (errTit) {
      console.warn(`[IA historia ${historiaId}] Error actualizando título:`, errTit.message);
    }

    const { error: errIns } = await supabase
      .from('analisis_comparativos')
      .upsert({
        historia_id: historiaId,
        es_causa_penal_sin_condena: analisis.es_causa_penal_sin_condena,
        consenso_factico: analisis.consenso_factico,
        diferencias_enfoque: analisis.diferencias_enfoque,
        datos_exclusivos_o_discrepancias: analisis.datos_exclusivos_o_discrepancias,
        generado_en: new Date().toISOString()
      }, { onConflict: 'historia_id' });

    if (errIns) {
      console.error(`[IA historia ${historiaId}] Error guardando análisis en DB:`, errIns.message);
      return false;
    }

    console.log(`[IA historia ${historiaId}] OK -> "${analisis.titulo_neutral}"`);
    return true;
  } catch (err) {
    console.warn(`[Comparador historia ${historiaId}] Rechazado o error:`, err.message);
    return false;
  }
}

async function ejecutarIngesta() {
  console.log('[Ingesta] Iniciando ciclo seguro...');

  const [{ data: fuentes, error: errF }, { data: categorias, error: errC }] = await Promise.all([
    supabase.from('fuentes').select('*').eq('activa', true),
    supabase.from('categorias').select('id, slug')
  ]);
  if (errF || errC) throw errF || errC;

  const mapaCategorias = new Map(categorias.map(c => [c.slug, c.id]));
  let insertados = 0;

  for (const fuente of fuentes) {
    try {
      const robots = await verificarRobotsTxt(fuente.url_rss);
      await supabase.rpc('priv_registrar_auditoria', {
        p_tipo_evento: 'verificacion_robots_txt',
        p_fuente_id: fuente.id,
        p_contenido_id: null,
        p_detalle: robots
      });

      if (!robots.permitido) {
        console.warn(`[robots.txt] Saltando ${fuente.nombre}: ${robots.motivo}`);
        continue;
      }

      const res = await fetchSeguro(fuente.url_rss);
      if (!res.ok) {
        console.warn(`[RSS] ${fuente.nombre} respondió HTTP ${res.status}`);
        continue;
      }

      const xmlText = await res.text();
      const parsed = xmlParser.parse(xmlText);
      const items = extraerItemsRss(parsed).slice(0, 20);
      let sinLink = 0;
      let rechazadas = 0;
      let insertadasFuente = 0;
      let primerRechazo = null;
      let primerErrorIns = null;

      if (items.length === 0) {
        console.warn(`[RSS] ${fuente.nombre}: 0 items. Inicio: ${xmlText.replace(/\s+/g, ' ').slice(0, 140)}`);
      }

      for (const raw of items) {
        const item = normalizarItem(raw);
        if (!item.link || !item.link.startsWith('http')) {
          sinLink++;
          continue;
        }

        const evalRes = evaluarPiezaEditorial({
          url: item.link,
          titular: item.titular,
          descripcion: item.descripcion,
          categoriasRss: item.categoriasRss,
          fuente
        });

        if (!evalRes.aceptada) {
          rechazadas++;
          if (!primerRechazo) primerRechazo = evalRes;
          continue;
        }

        const hashContenido = crypto
          .createHash('sha256')
          .update(`${item.link}|${item.titular}`)
          .digest('hex');

        const { data: upserted, error: errIns } = await supabase
          .from('contenidos')
          .upsert({
            fuente_id: fuente.id,
            url_original: item.link,
            hash_contenido: hashContenido,
            tipo_pieza: evalRes.tipo_pieza,
            titular: item.titular,
            extracto_publico: evalRes.extractoPublico,
            categoria_id: mapaCategorias.get(evalRes.categoriaSlug) || mapaCategorias.get('general'),
            jurisdiccion_hecho_id: evalRes.jurisdiccionHechoId,
            es_nacional: evalRes.esNacional,
            es_patrocinado: evalRes.es_patrocinado,
            es_encuesta_electoral: evalRes.es_encuesta_electoral,
            entidades_extraidas: evalRes.entidades,
            shingles_hashes: evalRes.shinglesHashes,
            publicado_en: item.fecha
          }, { onConflict: 'url_original', ignoreDuplicates: true })
          .select('id');

        if (errIns) {
          if (!primerErrorIns) primerErrorIns = errIns.message;
        } else if (upserted?.length) {
          insertados++;
          insertadasFuente++;
        }
      }

      console.log(
        `[RSS] ${fuente.nombre}: items=${items.length} sinLink=${sinLink} rechazadas=${rechazadas} nuevas=${insertadasFuente}` +
        (primerRechazo ? ` | rechazo=${JSON.stringify(primerRechazo)}` : '') +
        (primerErrorIns ? ` | errDB=${primerErrorIns}` : '')
      );
    } catch (err) {
      console.error(`[Error fuente ${fuente.nombre}]:`, err.message);
    }
  }

  console.log(`[Ingesta] Nuevos contenidos válidos: ${insertados}`);
  await agruparYCompararHistorias();
}

async function agruparYCompararHistorias() {
  const hace48h = new Date(Date.now() - 48 * 3600 * 1000).toISOString();

  const { data: recientes, error } = await supabase
    .from('contenidos')
    .select('id, fuente_id, titular, extracto_publico, categoria_id, jurisdiccion_hecho_id, entidades_extraidas, shingles_hashes, publicado_en, fuentes(nombre, nivel_rigor, grupo_empresarial)')
    .in('tipo_pieza', ['noticia', 'investigacion', 'comunicado_oficial'])
    .eq('es_patrocinado', false)
    .eq('estado_origen', 'activo')
    .gte('publicado_en', hace48h)
    .order('publicado_en', { ascending: false })
    .limit(300);

  if (error) {
    console.error('[Clustering] Error leyendo contenidos:', error.message);
    return;
  }
  if (!recientes?.length) {
    console.log('[Clustering] Sin contenidos recientes en las últimas 48h.');
    return;
  }

  const idsRecientes = recientes.map(r => r.id);
  const { data: yaVinculados, error: errV } = await supabase
    .from('historia_contenidos')
    .select('contenido_id, historia_id')
    .in('contenido_id', idsRecientes);

  if (errV) {
    console.error('[Clustering] Error leyendo vínculos:', errV.message);
    return;
  }

  const mapaVinculos = new Map((yaVinculados || []).map(v => [v.contenido_id, v.historia_id]));
  const historiasModificadas = new Set();
  let nuevasHistorias = 0;
  let agrupadosExistentes = 0;

  for (const art of recientes) {
    if (mapaVinculos.has(art.id)) continue;

    let mejorHistoriaId = null;
    let mejorSimilitud = 0;

    for (const candidato of recientes) {
      if (candidato.id === art.id || !mapaVinculos.has(candidato.id)) continue;
      const simEntidades = jaccardArrays(art.entidades_extraidas, candidato.entidades_extraidas);
      const mismaJurisdiccion = art.jurisdiccion_hecho_id === candidato.jurisdiccion_hecho_id;
      const umbral = mismaJurisdiccion ? 0.28 : 0.36;

      if (simEntidades >= umbral && simEntidades > mejorSimilitud) {
        mejorSimilitud = simEntidades;
        mejorHistoriaId = mapaVinculos.get(candidato.id);
      }
    }

    if (!mejorHistoriaId) {
      const { data: nuevaH, error: errH } = await supabase
        .from('historias')
        .insert({
          titulo_neutral: art.titular,
          categoria_principal_id: art.categoria_id,
          jurisdiccion_principal_id: art.jurisdiccion_hecho_id,
          es_encuesta_electoral: /\b(encuesta|sondeo|intención de voto)\b/i.test(art.titular),
          primera_publicacion: art.publicado_en,
          ultima_actualizacion: art.publicado_en
        })
        .select('id')
        .single();
      if (errH || !nuevaH) continue;
      mejorHistoriaId = nuevaH.id;
      nuevasHistorias++;
    } else {
      agrupadosExistentes++;
    }

    await supabase.from('historia_contenidos').upsert({
      historia_id: mejorHistoriaId,
      contenido_id: art.id,
      similitud: Number((mejorSimilitud || 1).toFixed(3))
    });
    mapaVinculos.set(art.id, mejorHistoriaId);
    historiasModificadas.add(mejorHistoriaId);
  }

  console.log(
    `[Clustering] Recientes=${recientes.length} yaVinculados=${yaVinculados?.length || 0} ` +
    `nuevasHistorias=${nuevasHistorias} agrupados=${agrupadosExistentes} aRecalcular=${historiasModificadas.size}`
  );

  const iaHabilitada = Boolean(process.env.GEMINI_API_KEY);
  const maxLlamadasIA = Number(process.env.GEMINI_MAX_POR_CICLO) || 5;
  if (!iaHabilitada) {
    console.log('[IA] GEMINI_API_KEY no configurada: se omite análisis comparativo.');
  }

  let llamadasIA = 0;
  let analisisGuardados = 0;
  const intentadasIA = new Set();

  for (const historiaId of historiasModificadas) {
    const arts = await obtenerArticulosHistoria(historiaId);
    if (!arts.length) continue;

    const eco = calcularFuentesIndependientes(arts);

    for (const a of arts) {
      await supabase
        .from('historia_contenidos')
        .update({ es_replica: eco.mapaReplicas.get(a.id) || false })
        .eq('historia_id', historiaId)
        .eq('contenido_id', a.id);
    }

    const ultimaFecha = arts.map(a => a.publicado_en).sort().at(-1);
    await supabase.from('historias').update({
      cantidad_medios: arts.length,
      fuentes_independientes_n: eco.independientes,
      nivel_verificacion: eco.nivelVerificacion,
      es_gacetilla_masiva: eco.esGacetillaMasiva,
      es_encuesta_electoral: arts.some(a => a.es_encuesta_electoral),
      ultima_actualizacion: ultimaFecha
    }).eq('id', historiaId);

    if (iaHabilitada && eco.independientes >= 2 && llamadasIA < maxLlamadasIA) {
      intentadasIA.add(historiaId);
      llamadasIA++;
      if (await analizarYGuardarIA(historiaId, arts)) analisisGuardados++;
    }
  }

  // Backfill: completar historias contrastadas de portada que todavía no tienen análisis IA
  if (iaHabilitada && llamadasIA < maxLlamadasIA) {
    const { data: candidatas, error: errPend } = await supabase
      .from('historias')
      .select('id, analisis_comparativos(historia_id)')
      .eq('estado', 'activa')
      .gte('fuentes_independientes_n', 2)
      .order('fuentes_independientes_n', { ascending: false })
      .order('ultima_actualizacion', { ascending: false })
      .limit(30);

    if (errPend) {
      console.warn('[IA Backfill] Error consultando pendientes:', errPend.message);
    } else {
      const pendientes = (candidatas || []).filter(h => {
        if (intentadasIA.has(h.id)) return false;
        const a = h.analisis_comparativos;
        return !a || (Array.isArray(a) && a.length === 0);
      });

      for (const h of pendientes) {
        if (llamadasIA >= maxLlamadasIA) break;
        const arts = await obtenerArticulosHistoria(h.id);
        if (arts.length < 2) continue;
        const eco = calcularFuentesIndependientes(arts);
        if (eco.independientes < 2) continue;

        intentadasIA.add(h.id);
        llamadasIA++;
        if (await analizarYGuardarIA(h.id, arts)) analisisGuardados++;
      }
    }
  }

  console.log(`[Clustering] Historias actualizadas=${historiasModificadas.size} | IA intentadas=${llamadasIA} guardadas=${analisisGuardados}`);
}

ejecutarIngesta().catch(err => {
  console.error('[Ingesta fatal]:', err);
  process.exit(1);
});
