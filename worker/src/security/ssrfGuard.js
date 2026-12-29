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

// Conserva soporte a options.all (Node 20 / undici 7) y valida TODAS las IPs resueltas
export function lookupSeguro(hostname, options, callback) {
  const opts = typeof options === 'number'
    ? { family: options }
    : (typeof options === 'function' ? {} : (options || {}));
  const cb = typeof options === 'function' ? options : callback;

  dns.lookup(hostname, { family: opts.family || 0, all: true }, (err, addresses) => {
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

export async function fetchSeguro(urlStr, opts = {}, maxRedirects = 4) {
  const { headers: customHeaders, ...fetchOpts } = opts;
  let actual = urlStr;

  for (let salto = 0; salto <= maxRedirects; salto++) {
    const url = new URL(actual);
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error(`Protocolo no permitido: ${url.protocol}`);
    }

    const res = await undiciFetch(url.toString(), {
      dispatcher: agenteHttpSeguro,
      ...fetchOpts,
      redirect: 'manual',
      headers: {
        'User-Agent': 'RadarInformativoAR-Bot/1.0 (+https://radar-ar.com.ar/#transparencia)',
        'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        ...(customHeaders || {})
      }
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      await res.body?.cancel();
      if (!loc || salto === maxRedirects) return res;
      actual = new URL(loc, url).toString();
      continue;
    }

    return res;
  }
}

function coincideRuta(pathTarget, ruta) {
  const anclado = ruta.endsWith('$');
  const base = anclado ? ruta.slice(0, -1) : ruta;
  const escaped = base.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${anclado ? '$' : ''}`).test(pathTarget);
}

function especificidad(ruta) {
  return ruta.replace(/[*$]/g, '').length;
}

const cacheRobots = new Map();

// Verificación de robots.txt (RFC 9309: prioridad a RadarInformativoAR-Bot,
// soporte Allow/Disallow con regla más específica y Allow ganador en empate)
export async function verificarRobotsTxt(urlObjetivo) {
  const u = new URL(urlObjetivo);
  const origin = `${u.protocol}//${u.host}`;
  const ahora = Date.now();
  const cached = cacheRobots.get(origin);

  let reglas;
  if (cached && cached.expiraEn > ahora) {
    reglas = cached.reglas;
  } else {
    try {
      const res = await fetchSeguro(`${origin}/robots.txt`);
      if (res.status === 404 || res.status === 410) {
        reglas = { estado: 'permitir_todo', reglas: [], motivo: `robots_http_${res.status}` };
      } else if (res.status >= 500) {
        reglas = { estado: 'bloquear_todo', reglas: ['/'], motivo: `robots_fail_closed_${res.status}` };
      } else if (!res.ok) {
        reglas = { estado: 'permitir_todo', reglas: [], motivo: `robots_http_${res.status}` };
      } else {
        const texto = await res.text();
        const reglasBot = [];
        const reglasGeneral = [];
        let grupoActual = [];
        let enReglas = false;

        for (const raw of texto.split(/\r?\n/)) {
          const linea = raw.split('#')[0].trim();
          if (!linea) continue;

          const mUa = linea.match(/^user-agent:\s*(.+)$/i);
          if (mUa) {
            if (enReglas) {
              grupoActual = [];
              enReglas = false;
            }
            grupoActual.push(mUa[1].trim().toLowerCase());
            continue;
          }

          const mRule = linea.match(/^(allow|disallow):\s*(.*)$/i);
          if (mRule && grupoActual.length) {
            enReglas = true;
            const tipo = mRule[1].toLowerCase();
            const ruta = mRule[2].trim();
            if (!ruta) continue; // Disallow: vacío equivale a permitir todo

            const regla = { tipo, ruta };
            if (grupoActual.some(ua => ua.includes('radarinformativoar-bot'))) {
              reglasBot.push(regla);
            }
            if (grupoActual.includes('*')) {
              reglasGeneral.push(regla);
            }
          }
        }

        // Grupo específico tiene prioridad sobre "*" (RFC 9309)
        const activas = reglasBot.length ? reglasBot : reglasGeneral;
        reglas = { estado: 'reglas', reglas: activas, motivo: 'permitido' };
      }
    } catch (err) {
      const detalle = err.cause?.message || err.message || 'error';
      reglas = { estado: 'bloquear_todo', reglas: ['/'], motivo: `robots_error_fail_closed:${detalle.slice(0, 60)}` };
    }
    cacheRobots.set(origin, {
      reglas,
      expiraEn: ahora + (reglas.estado === 'bloquear_todo' ? 120_000 : 600_000)
    });
  }

  if (reglas.estado === 'bloquear_todo') return { permitido: false, motivo: reglas.motivo };
  if (reglas.estado === 'permitir_todo') return { permitido: true, motivo: reglas.motivo };

  const pathTarget = `${u.pathname}${u.search}`;
  let mejor = null;
  for (const r of reglas.reglas) {
    if (coincideRuta(pathTarget, r.ruta)) {
      if (
        !mejor ||
        especificidad(r.ruta) > especificidad(mejor.ruta) ||
        (especificidad(r.ruta) === especificidad(mejor.ruta) && r.tipo === 'allow')
      ) {
        mejor = r;
      }
    }
  }

  if (mejor && mejor.tipo === 'disallow') {
    return { permitido: false, motivo: `disallow:${mejor.ruta}` };
  }
  return { permitido: true, motivo: 'permitido' };
}
