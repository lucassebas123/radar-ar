import { getSupabaseAdmin } from './_supabase.js';

function escaparLike(str = '') {
  return String(str)
    .trim()
    .slice(0, 80)
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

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
      solo_contrastadas = 'false',
      ocultar_gacetillas = 'false',
      q = '',
      page = '1',
      limit = '25'
    } = req.query;

    const modoVeda = process.env.MODO_VEDA_ELECTORAL === 'true';
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 25));
    const offset = (pageNum - 1) * limitNum;

    const { data: idsRows, error: errRpc } = await supabase.rpc('filtrar_historias_ids', {
      p_historia_id: historia_id ? Number(historia_id) : null,
      p_provincia: provincia || null,
      p_categoria_slug: categoria || null,
      p_rigor: ['A', 'B', 'C'].includes(rigor) ? rigor : null,
      p_medio_id: medio_id ? Number(medio_id) : null,
      p_acceso_libre: acceso_libre === 'true',
      p_desde: desde ? `${desde}T00:00:00Z` : null,
      p_hasta: hasta ? `${hasta}T23:59:59Z` : null,
      p_solo_contrastadas: solo_contrastadas === 'true',
      p_ocultar_gacetillas: ocultar_gacetillas === 'true',
      p_modo_veda: modoVeda,
      p_query_escapada: q ? escaparLike(q) : null,
      p_limit: limitNum,
      p_offset: offset
    });

    if (errRpc) throw errRpc;

    const ids = (idsRows || []).map(r => r.historia_id);
    const total = Number(idsRows?.[0]?.total_encontradas || 0);

    if (!ids.length) {
      return res.status(200).json({ modo_veda: modoVeda, total: 0, page: pageNum, limit: limitNum, historias: [] });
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
