import { getSupabaseAdmin } from './_supabase.js';

const NIVELES_VALIDOS = new Set(['documentado', 'contrastado', 'fuente_unica']);
const ORDENES_VALIDOS = new Set(['cobertura', 'recientes', 'medios']);

function escaparLike(str = '') {
  return String(str)
    .trim()
    .slice(0, 80)
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

function enteroPositivo(valor) {
  const num = Number(valor);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

  const modoVeda = process.env.MODO_VEDA_ELECTORAL === 'true';
  if (modoVeda) res.setHeader('Cache-Control', 'no-store');

  try {
    const supabase = getSupabaseAdmin();
    const {
      historia_id = '',
      provincia = '',
      categoria = '',
      rigor = '',
      medio_id = '',
      acceso_libre = 'false',
      desde = '',
      hasta = '',
      horas = '',
      nivel = '',
      orden = 'cobertura',
      solo_contrastadas = 'false',
      ocultar_gacetillas = 'false',
      q = '',
      page = '1',
      limit = '25'
    } = req.query;

    const pageNum = Math.max(1, enteroPositivo(page) || 1);
    const limitNum = Math.min(50, Math.max(1, enteroPositivo(limit) || 25));
    const offset = (pageNum - 1) * limitNum;

    let desdeIso = desde ? `${desde}T00:00:00Z` : null;
    const horasNum = Number(horas);
    if (Number.isFinite(horasNum) && horasNum > 0 && horasNum <= 720) {
      const desdeHoras = new Date(Date.now() - horasNum * 3600 * 1000).toISOString();
      // Si ambos filtros están presentes, prevalece la ventana más restrictiva
      desdeIso = desdeIso && desdeIso > desdeHoras ? desdeIso : desdeHoras;
    }

    const { data: idsRows, error: errRpc } = await supabase.rpc('filtrar_historias_ids', {
      p_historia_id: enteroPositivo(historia_id),
      p_provincia: provincia || null,
      p_categoria_slug: categoria || null,
      p_nivel: NIVELES_VALIDOS.has(nivel) ? nivel : null,
      p_rigor: ['A', 'B', 'C'].includes(rigor) ? rigor : null,
      p_medio_id: enteroPositivo(medio_id),
      p_acceso_libre: acceso_libre === 'true',
      p_desde: desdeIso,
      p_hasta: hasta ? `${hasta}T23:59:59Z` : null,
      p_solo_contrastadas: solo_contrastadas === 'true',
      p_ocultar_gacetillas: ocultar_gacetillas === 'true',
      p_modo_veda: modoVeda,
      p_query_escapada: q ? escaparLike(q) : null,
      p_orden: ORDENES_VALIDOS.has(orden) ? orden : 'cobertura',
      p_limit: limitNum,
      p_offset: offset
    });

    if (errRpc) throw errRpc;

    const ids = (idsRows || [])
      .map(r => r.historia_id)
      .filter(id => id !== null && id !== undefined);
    const total = Number(idsRows?.[0]?.total_encontradas || 0);

    if (!ids.length) {
      return res.status(200).json({ modo_veda: modoVeda, total, page: pageNum, limit: limitNum, historias: [] });
    }

    const { data: historias, error: errH } = await supabase
      .from('historias')
      .select(`
        id, titulo_neutral, nivel_verificacion, cantidad_medios,
        fuentes_independientes_n, es_gacetilla_masiva, es_encuesta_electoral,
        primera_publicacion, ultima_actualizacion,
        categorias ( slug, nombre ),
        jurisdicciones ( id, nombre, region ),
        analisis_comparativos (
          es_causa_penal_sin_condena, consenso_factico,
          diferencias_enfoque, datos_exclusivos_o_discrepancias
        ),
        historia_contenidos (
          es_replica,
          contenidos (
            id, titular, extracto_publico, url_original, tipo_pieza,
            es_patrocinado, publicado_en, estado_origen,
            fuentes ( id, nombre, nivel_rigor, tipo_fuente, jurisdiccion_sede_id, requiere_suscripcion, acepta_utm )
          )
        )
      `)
      .in('id', ids);

    if (errH) throw errH;

    const mapa = new Map((historias || []).map(h => [h.id, h]));
    const ordenadas = ids
      .map(id => mapa.get(id))
      .filter(Boolean)
      .map(h => ({
        ...h,
        historia_contenidos: (h.historia_contenidos || []).filter(
          hc => hc.contenidos && hc.contenidos.estado_origen !== 'eliminado_en_origen'
        )
      }));

    return res.status(200).json({
      modo_veda: modoVeda,
      total,
      page: pageNum,
      limit: limitNum,
      historias: ordenadas
    });
  } catch (err) {
    console.error('[API /historias]', err);
    return res.status(500).json({ error: 'No se pudieron cargar las historias' });
  }
}
