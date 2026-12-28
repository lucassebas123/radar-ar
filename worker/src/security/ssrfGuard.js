import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

export function esIpPrivadaOReservada(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return (
      p[0] === 0 || p[0] === 10 || p[0] === 127 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    );
  }
  const low = ip.toLowerCase();
  return low === '::1' || low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd');
}

export const agenteHttpSeguro = new Agent({
  connectTimeout: 10000,
  headersTimeout: 12000,
  bodyTimeout: 15000,
  connect: {
    lookup: (hostname, options, callback) => {
      const wantsAll = typeof options === 'object' && options !== null && Boolean(options.all);
      const family = typeof options === 'number' ? options : (options?.family || 0);
      dns.lookup(hostname, { family, all: true }, (err, addresses) => {
        if (err) return callback(err);
        if (!addresses || addresses.length === 0) {
          return callback(new Error(`DNS sin resultados para ${hostname}`));
        }
        for (const entry of addresses) {
          if (esIpPrivadaOReservada(entry.address)) {
            return callback(new Error(`SSRF bloqueado: ${hostname} -> ${entry.address}`));
          }
        }
        if (wantsAll) return callback(null, addresses);
        callback(null, addresses[0].address, addresses[0].family);
      });
    }
  }
});

export async function fetchSeguro(urlStr, opts = {}) {
  const { maxRedirects = 4, headers: customHeaders, ...fetchOpts } = opts;
  let currentUrl = new URL(urlStr);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!['http:', 'https:'].includes(currentUrl.protocol)) {
      throw new Error(`Protocolo no permitido: ${currentUrl.protocol}`);
    }

    const res = await undiciFetch(currentUrl.toString(), {
      dispatcher: agenteHttpSeguro,
      ...fetchOpts,
      redirect: 'manual',
      headers: {
        'User-Agent': 'RadarInformativoAR-Bot/1.0 (+https://radar-ar-eta.vercel.app/#transparencia)',
        'Accept': 'application/rss+xml, application/xml, text/xml, text/plain;q=0.9',
        ...(customHeaders || {})
      }
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      await res.body?.cancel();
      if (!location) return res;
      if (hop === maxRedirects) {
        throw new Error(`Demasiadas redirecciones (${maxRedirects}) en ${urlStr}`);
      }
      currentUrl = new URL(location, currentUrl);
      continue;
    }

    return res;
  }
}

// Verificación liviana de robots.txt para la ruta solicitada
export async function verificarRobotsTxt(urlRss) {
  try {
    const u = new URL(urlRss);
    const robotsUrl = `${u.protocol}//${u.host}/robots.txt`;
    const res = await fetchSeguro(robotsUrl);
    if (!res.ok) return { permitido: true, motivo: `robots_http_${res.status}` };

    const texto = await res.text();
    const lineas = texto.split(/\r?\n/);
    let aplicaAGeneral = false;

    for (const raw of lineas) {
      const linea = raw.split('#')[0].trim();
      if (!linea) continue;
      if (/^user-agent:\s*\*/i.test(linea)) {
        aplicaAGeneral = true;
      } else if (/^user-agent:/i.test(linea)) {
        aplicaAGeneral = false;
      } else if (aplicaAGeneral && /^disallow:/i.test(linea)) {
        const ruta = linea.replace(/^disallow:/i, '').trim();
        if (ruta === '/' || (ruta.length > 1 && u.pathname.startsWith(ruta))) {
          return { permitido: false, motivo: `disallow:${ruta}` };
        }
      }
    }
    return { permitido: true, motivo: 'permitido' };
  } catch (err) {
    return { permitido: true, motivo: `robots_error:${err.message.slice(0, 60)}` };
  }
}
