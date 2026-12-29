const buckets = new Map();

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

  if (buckets.size > 2000) {
    for (const [k, v] of buckets) {
      if (ahora > v.resetAt) buckets.delete(k);
    }
  }
  return registro.count <= maxReq;
}
