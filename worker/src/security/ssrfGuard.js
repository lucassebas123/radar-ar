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
        'User-Agent': 'RadarInformativoAR-Bot/1.0 (+https://radar-ar.com.ar/#transparencia)',
        'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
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

// Verificación de robots.txt (RFC 9309: prioridad a RadarInformativoAR-Bot, soporte Allow/Disallow)
export async function verificarRobotsTxt(urlRss) {
  try {
    const u = new URL(urlRss);
    const robotsUrl = `${u.protocol}//${u.host}/robots.txt`;
    const res = await fetchSeguro(robotsUrl);
    if (!res.ok) return { permitido: true, motivo: `robots_http_${res.status}` };

    const texto = await res.text();
    const lineas = texto.split(/\r?\n/);

    const reglasBot = [];
    const reglasGeneral = [];
    let grupoActual = [];
    let enReglas = false;

    for (const raw of lineas) {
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
        if (!ruta) continue;

        const regla = { tipo, ruta };
        if (grupoActual.some(ua => ua.includes('radarinformativoar-bot'))) {
          reglasBot.push(regla);
        }
        if (grupoActual.includes('*')) {
          reglasGeneral.push(regla);
        }
      }
    }

    const activas = reglasBot.length ? reglasBot : reglasGeneral;
    const pathTarget = `${u.pathname}${u.search}`;
    let mejor = null;

    for (const r of activas) {
      if (pathTarget.startsWith(r.ruta)) {
        if (
          !mejor ||
          r.ruta.length > mejor.ruta.length ||
          (r.ruta.length === mejor.ruta.length && r.tipo === 'allow')
        ) {
          mejor = r;
        }
      }
    }

    if (mejor && mejor.tipo === 'disallow') {
      return { permitido: false, motivo: `disallow:${mejor.ruta}` };
    }
    return { permitido: true, motivo: 'permitido' };
  } catch (err) {
    return { permitido: true, motivo: `robots_error:${err.message.slice(0, 60)}` };
  }
}
