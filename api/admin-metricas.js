import crypto from 'node:crypto';
import { getSupabaseAdmin } from './_supabase.js';
import { verificarRateLimit } from './_rateLimit.js';

function tokenValido(headerAuth = '') {
  const esperado = process.env.ADMIN_SECRET_TOKEN;
  if (!esperado) return false;
  const recibido = headerAuth.replace(/^Bearer\s+/i, '').trim();
  const a = Buffer.from(recibido);
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

  const ip = (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() || '0.0.0.0';
  if (!verificarRateLimit(ip, 'admin', 10, 60_000)) {
    return res.status(429).json({ error: 'Demasiados intentos' });
  }

  if (!tokenValido(req.headers.authorization)) {
    return res.status(401).json({ error: 'No autorizado' });
  }

  try {
    const dias = Math.max(1, Math.min(365, Number(req.query.dias) || 30));
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc('priv_reporte_trafico_medios', { p_dias: dias });
    if (error) throw error;

    return res.status(200).json({
      ventana_dias: dias,
      generado_en: new Date().toISOString(),
      medios: data || []
    });
  } catch (err) {
    console.error('[API /admin-metricas]', err);
    return res.status(500).json({ error: 'Error generando reporte privado' });
  }
}
