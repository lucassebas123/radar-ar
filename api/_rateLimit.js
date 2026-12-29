const buckets = new Map();
const MAX_BUCKETS = 2000;

// Vercel inyecta cabeceras confiables; el valor más a la derecha de XFF es el
// añadido por el proxy (el más a la izquierda puede ser forjado por el cliente).
export function ipConfiable(headers = {}) {
  const directa = headers['x-vercel-forwarded-for'] || headers['x-real-ip'];
  if (directa) return String(directa).split(',')[0].trim();
  const xff = (headers['x-forwarded-for'] || '').toString().split(',');
  return xff.at(-1)?.trim() || '0.0.0.0';
}

export function verificarRateLimit(ip, clave, maxReq, ventanaMs) {
  const ahora = Date.now();
  const id = `${clave}:${ip}`;
  const registro = buckets.get(id) || { count: 0, resetAt: ahora + ventanaMs };

  if (ahora > registro.resetAt) {
    registro.count = 0;
    registro.resetAt = ahora + ventanaMs;
  }
  registro.count++;
  buckets.set(id, registro);

  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets) {
      if (ahora > v.resetAt) buckets.delete(k);
    }
    for (const k of buckets.keys()) {
      if (buckets.size <= MAX_BUCKETS) break;
      buckets.delete(k);
    }
  }
  return registro.count <= maxReq;
}
