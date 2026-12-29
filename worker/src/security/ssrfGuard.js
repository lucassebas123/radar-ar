import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

function ipv4Privada(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => Number.isNaN(n) || n < 0 || n > 255)) return true;
  return (
    p[0] === 0 ||
    p[0] === 10 ||
    p[0] === 127 ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 0 && p[2] === 0) ||
    (p[0] === 192 && p[1] === 0 && p[2] === 2) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 198 && (p[1] === 18 || p[1] === 19)) ||
    (p[0] === 198 && p[1] === 51 && p[2] === 100) ||
    (p[0] === 203 && p[1] === 0 && p[2] === 113) ||
    p[0] >= 224
  );
}

export function esIpPrivadaOReservada(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) return ipv4Privada(ip);

  const low = ip.toLowerCase();
  if (low.startsWith('::ffff:')) {
    const tail = low.slice(7);
    if (net.isIPv4(tail)) return ipv4Privada(tail);
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const mapped = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return ipv4Privada(mapped);
      }
    }
    return true;
  }

  return (
    low === '::' ||
    low === '::1' ||
    low.startsWith('fc') ||
    low.startsWith('fd') ||
    /^fe[89ab]/.test(low) ||
    low.startsWith('ff') ||
    low.startsWith('2001:db8:') ||
    low.startsWith('64:ff9b:')
  );
}

export function lookupSeguro(hostname, options, callback) {
  const opts = typeof options === 'function' ? {} : (options || {});
  const cb = typeof options === 'function' ? options : callback;

  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err);
    if (!addresses || !addresses.length) {
      return cb(new Error(`Sin resolución DNS para ${hostname}`));
    }
    for (const entry of addresses) {
      if (esIpPrivadaOReservada(entry.address)) {
        return cb(new Error(`SSRF bloqueado: ${hostname} -> ${entry.address}`));
      }
    }
    if (opts.all) return cb(null, addresses);
    return cb(null, addresses[0].address, addresses[0].family);
  });
}

export const agenteHttpSeguro = new Agent({
  connectTimeout: 10000,
  headersTimeout: 12000,
  bodyTimeout: 15000,
  connect: {
    lookup: lookupSeguro
  }
});

export async function fetchSeguro(urlStr, opts = {}, maxRedirects = 3) {
  let actual = urlStr;

  for (let salto = 0; salto <= maxRedirects; salto++) {
    const url = new URL(actual);
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error(`Protocolo no permitido: ${url.protocol}`);
    }

    const res = await undiciFetch(url.toString(), {
      dispatcher: agenteHttpSeguro,
      redirect: 'manual',
      headers: {
        'User-Agent': 'RadarInformativoAR-Bot/1.0 (+https://radar-ar.com.ar/#transparencia)',
        'Accept': 'application/rss+xml, application/xml, text/xml, text/plain;q=0.9',
        ...(opts.headers || {})
      },
      ...opts
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc || salto === maxRedirects) return res;
      actual = new URL(loc, url).toString();
      continue;
    }

    return res;
  }
}

const cacheRobots = new Map();

export async function verificarRobotsTxt(urlObjetivo) {
  const u = new URL(urlObjetivo);
  const origin = `${u.protocol}//${u.host}`;

  let reglas = cacheRobots.get(origin);
  if (!reglas) {
    try {
      const res = await fetchSeguro(`${origin}/robots.txt`);
      if (res.status === 404 || res.status === 410) {
        reglas = { estado: 'permitir_todo', disallow: [], motivo: `robots_http_${res.status}` };
      } else if (res.status >= 500) {
        reglas = { estado: 'bloquear_todo', disallow: ['/'], motivo: `robots_fail_closed_${res.status}` };
      } else if (!res.ok) {
        reglas = { estado: 'permitir_todo', disallow: [], motivo: `robots_http_${res.status}` };
      } else {
        const texto = await res.text();
        const disallow = [];
        let aplica = false;
        for (const raw of texto.split(/\r?\n/)) {
          const linea = raw.split('#')[0].trim();
          if (!linea) continue;
          if (/^user-agent:\s*(\*|radarinformativoar-bot)/i.test(linea)) aplica = true;
          else if (/^user-agent:/i.test(linea)) aplica = false;
          else if (aplica && /^disallow:/i.test(linea)) {
            const ruta = linea.replace(/^disallow:/i, '').trim();
            if (ruta) disallow.push(ruta);
          }
        }
        reglas = { estado: 'reglas', disallow, motivo: 'permitido' };
      }
    } catch (err) {
      const detalle = err.cause?.message || err.message || 'error';
      reglas = { estado: 'bloquear_todo', disallow: ['/'], motivo: `robots_error_fail_closed:${detalle.slice(0, 60)}` };
    }
    cacheRobots.set(origin, reglas);
  }

  if (reglas.estado === 'bloquear_todo') return { permitido: false, motivo: reglas.motivo };
  for (const ruta of reglas.disallow) {
    if (ruta === '/' || (ruta.length > 1 && u.pathname.startsWith(ruta))) {
      return { permitido: false, motivo: `disallow:${ruta}` };
    }
  }
  return { permitido: true, motivo: reglas.motivo };
}
