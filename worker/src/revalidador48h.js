import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { WebSocket as UndiciWebSocket } from 'undici';
import { fetchSeguro } from './security/ssrfGuard.js';
import { calcularFuentesIndependientes } from './editorial/filtrosCalidad.js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false }, realtime: { transport: globalThis.WebSocket ?? UndiciWebSocket } }
);

async function recalcularHistoria(historiaId) {
  const { data: links, error } = await supabase
    .from('historia_contenidos')
    .select('contenido_id, contenidos(id, fuente_id, estado_origen, es_encuesta_electoral, shingles_hashes, publicado_en, fuentes(nivel_rigor, grupo_empresarial))')
    .eq('historia_id', historiaId);

  if (error) throw error;

  const vivos = (links || [])
    .map(l => l.contenidos)
    .filter(c => c && c.estado_origen !== 'eliminado_en_origen')
    .map(c => ({
      ...c,
      nivel_rigor: c.fuentes?.nivel_rigor,
      grupo_empresarial: c.fuentes?.grupo_empresarial
    }));

  if (vivos.length === 0) {
    const { error: errBaja } = await supabase
      .from('historias')
      .update({ estado: 'dada_de_baja' })
      .eq('id', historiaId);
    if (errBaja) throw errBaja;

    const { error: errAnalisis } = await supabase
      .from('analisis_comparativos')
      .delete()
      .eq('historia_id', historiaId);
    if (errAnalisis) throw errAnalisis;
    return;
  }

  const eco = calcularFuentesIndependientes(vivos);
  for (const c of vivos) {
    const { error: errReplica } = await supabase
      .from('historia_contenidos')
      .update({ es_replica: eco.mapaReplicas.get(c.id) || false })
      .eq('historia_id', historiaId)
      .eq('contenido_id', c.id);
    if (errReplica) throw errReplica;
  }

  const { error: errHistoria } = await supabase.from('historias').update({
    cantidad_medios: vivos.length,
    fuentes_independientes_n: eco.independientes,
    nivel_verificacion: eco.nivelVerificacion,
    es_gacetilla_masiva: eco.esGacetillaMasiva,
    es_encuesta_electoral: vivos.some(c => c.es_encuesta_electoral)
  }).eq('id', historiaId);
  if (errHistoria) throw errHistoria;

  if (eco.independientes < 2) {
    const { error: errAnalisis } = await supabase
      .from('analisis_comparativos')
      .delete()
      .eq('historia_id', historiaId);
    if (errAnalisis) throw errAnalisis;
  }
}

async function revalidar() {
  const hace48h = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const { data: notas, error } = await supabase
    .from('contenidos')
    .select('id, fuente_id, url_original')
    .eq('estado_origen', 'activo')
    .gte('publicado_en', hace48h)
    .limit(100);

  if (error) throw new Error(`Error leyendo contenidos para revalidar: ${error.message}`);

  const historiasAfectadas = new Set();
  let bajas = 0;

  for (const nota of notas || []) {
    try {
      // La verificación de bajas en origen no depende de permisos de rastreo (robots.txt)
      const res = await fetchSeguro(nota.url_original, { method: 'HEAD' });
      await res.body?.cancel();
      if (res.status === 404 || res.status === 410) {
        const { error: errUpdate } = await supabase
          .from('contenidos')
          .update({ estado_origen: 'eliminado_en_origen' })
          .eq('id', nota.id);
        if (errUpdate) throw errUpdate;

        const { error: errAuditoria } = await supabase.rpc('priv_registrar_auditoria', {
          p_tipo_evento: 'baja_por_404_medio',
          p_fuente_id: nota.fuente_id,
          p_contenido_id: nota.id,
          p_detalle: { http_status: res.status, url: nota.url_original }
        });
        if (errAuditoria) throw errAuditoria;

        const { data: rels, error: errRels } = await supabase
          .from('historia_contenidos')
          .select('historia_id')
          .eq('contenido_id', nota.id);
        if (errRels) throw errRels;

        for (const r of rels || []) historiasAfectadas.add(r.historia_id);
        bajas++;
      }
    } catch (err) {
      // Error temporal de red: no dar de baja, pero registrar en logs del cron
      console.warn(`[Revalidador] No se pudo verificar contenido ${nota.id}: ${err.message}`);
    }
  }

  for (const hId of historiasAfectadas) {
    await recalcularHistoria(hId);
  }

  console.log(`[Revalidador 48h] Revisadas: ${(notas || []).length}, bajas: ${bajas}, historias recalculadas: ${historiasAfectadas.size}`);
}

revalidar().catch(err => {
  console.error('[Revalidador fatal]:', err);
  process.exit(1);
});
