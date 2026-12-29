import crypto from 'node:crypto';
import { getSupabaseAdmin } from './_supabase.js';
import { ipConfiable, verificarRateLimit } from './_rateLimit.js';

const FALLBACK_EFIMERO = crypto.randomBytes(32).toString('hex');
const BOTS_REGEX = /(bot|crawl|spider|slurp|mediapartners|headless|python-requests|curl|wget|lighthouse|uptime)/i;

function hashVisitanteDiario(ip, ua) {
  const fecha = new Date().toISOString().slice(0, 10);
  const secret = process.env.BEACON_SECRET_MASTER || FALLBACK_EFIMERO;
  const salDiaria = crypto.createHmac('sha256', secret).update(fecha).digest('hex');
  return crypto.createHash('sha256').update(`${ip}|${ua}|${salDiaria}`).digest('hex');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();

  const ua = req.headers['user-agent'] || '';
  if (!ua || BOTS_REGEX.test(ua)) return res.status(204).end();

  const ip = ipConfiable(req.headers);
  if (!verificarRateLimit(ip, 'outbound', 30, 60_000)) return res.status(204).end();

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const contenidoId = Number(body.contenido_id);
    if (!Number.isInteger(contenidoId) || contenidoId <= 0) return res.status(204).end();

    const regionAprox = (req.headers['x-vercel-ip-country-region'] || '').toString().slice(0, 40) || null;
    const hash = hashVisitanteDiario(ip, ua);

    const supabase = getSupabaseAdmin();
    await supabase.rpc('priv_registrar_clic', {
      p_contenido_id: contenidoId,
      p_historia_id: body.historia_id ? Number(body.historia_id) : null,
      p_origen_pantalla: String(body.origen_pantalla || 'desconocido').slice(0, 30),
      p_posicion: Number.isInteger(body.posicion_en_lista) ? body.posicion_en_lista : null,
      p_region_aprox: regionAprox,
      p_hash_visitante: hash
    });
  } catch (err) {
    console.error('[API /outbound]', err.message);
  }

  return res.status(204).end();
}
