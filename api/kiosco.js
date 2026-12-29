import { getSupabaseAdmin } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

  try {
    const supabase = getSupabaseAdmin();
    const { fuente_id = '', incluir_opinion = 'false' } = req.query;

    const [
      { data: fuentes, error: errFuentes },
      { data: jurisdicciones, error: errJurisdicciones },
      { data: categorias, error: errCategorias }
    ] = await Promise.all([
      supabase.from('fuentes')
        .select('id, nombre, nivel_rigor, tipo_fuente, dominio, jurisdiccion_sede_id, requiere_suscripcion')
        .eq('activa', true)
        .order('nombre'),
      supabase.from('jurisdicciones').select('*').order('nombre'),
      supabase.from('categorias').select('*').order('nombre')
    ]);
    if (errFuentes || errJurisdicciones || errCategorias) {
      throw errFuentes || errJurisdicciones || errCategorias;
    }

    let notas = [];
    if (fuente_id) {
      let qNotas = supabase
        .from('contenidos')
        .select('id, titular, extracto_publico, url_original, tipo_pieza, es_patrocinado, publicado_en, categorias(nombre), jurisdicciones(nombre), fuentes(nombre, acepta_utm, requiere_suscripcion)')
        .eq('fuente_id', Number(fuente_id))
        .eq('estado_origen', 'activo')
        .order('publicado_en', { ascending: false })
        .limit(40);

      if (incluir_opinion !== 'true') qNotas = qNotas.neq('tipo_pieza', 'opinion');
      const { data, error: errNotas } = await qNotas;
      if (errNotas) throw errNotas;
      notas = data || [];
    }

    return res.status(200).json({ fuentes: fuentes || [], jurisdicciones: jurisdicciones || [], categorias: categorias || [], notas });
  } catch (err) {
    console.error('[API /kiosco]', err);
    return res.status(500).json({ error: 'Error consultando kiosco' });
  }
}
