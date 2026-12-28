import { getSupabaseAdmin } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

  try {
    const supabase = getSupabaseAdmin();
    const {
      provincia = '',
      categoria = '',
      desde = '',
      hasta = '',
      solo_contrastadas = 'false',
      ocultar_gacetillas = 'false',
      q = ''
    } = req.query;

    let query = supabase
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
      .eq('estado', 'activa')
      .order('fuentes_independientes_n', { ascending: false })
      .order('ultima_actualizacion', { ascending: false })
      .limit(40);

    // Cumplimiento Código Electoral Nacional (Veda)
    if (process.env.MODO_VEDA_ELECTORAL === 'true') {
      query = query.eq('es_encuesta_electoral', false);
    }

    if (provincia) query = query.eq('jurisdiccion_principal_id', provincia);
    if (solo_contrastadas === 'true') query = query.gte('fuentes_independientes_n', 2);
    if (ocultar_gacetillas === 'true') query = query.eq('es_gacetilla_masiva', false);
    if (desde) query = query.gte('ultima_actualizacion', `${desde}T00:00:00Z`);
    if (hasta) query = query.lte('ultima_actualizacion', `${hasta}T23:59:59Z`);
    if (q) query = query.ilike('titulo_neutral', `%${String(q).slice(0, 80)}%`);

    const { data, error } = await query;
    if (error) throw error;

    // Filtro por slug de categoría + limpieza de notas dadas de baja en origen
    const filtradas = (data || [])
      .filter(h => !categoria || h.categorias?.slug === categoria)
      .map(h => ({
        ...h,
        historia_contenidos: (h.historia_contenidos || []).filter(
          hc => hc.contenidos && hc.contenidos.estado_origen !== 'eliminado_en_origen'
        )
      }))
      .filter(h => h.historia_contenidos.length > 0);

    return res.status(200).json({
      modo_veda: process.env.MODO_VEDA_ELECTORAL === 'true',
      total: filtradas.length,
      historias: filtradas
    });
  } catch (err) {
    return res.status(500).json({ error: 'Error consultando historias', detalle: err.message });
  }
}
