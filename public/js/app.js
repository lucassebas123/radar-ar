if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const STORAGE_THEME = 'radar_ar_theme_v1';
const STORAGE_SAVED = 'radar_ar_saved_v1';
const STORAGE_PRESETS = 'radar_ar_presets_v1';
const STORAGE_MUTED = 'radar_ar_muted_v1';

const STOPWORDS_ES = new Set([
  'para', 'como', 'pero', 'sobre', 'entre', 'desde', 'hasta', 'contra', 'tras', 'ante',
  'bajo', 'segun', 'según', 'donde', 'cuando', 'quien', 'cual', 'porque', 'este', 'esta',
  'estos', 'estas', 'unos', 'unas', 'todo', 'toda', 'todos', 'todas', 'otro', 'otra',
  'otros', 'otras', 'mismo', 'misma', 'puede', 'pueden', 'podria', 'podría', 'sera', 'será',
  'fueron', 'habia', 'había', 'tiene', 'tienen', 'hace', 'hacen', 'dijo', 'aseguro', 'aseguró',
  'afirmo', 'afirmó', 'nuevo', 'nueva', 'nuevos', 'nuevas', 'anos', 'años', 'dias', 'días',
  'horas', 'ahora', 'hoy', 'ayer', 'manana', 'mañana', 'mas', 'más', 'menos', 'muy', 'bien',
  'solo', 'sólo', 'tambien', 'también', 'sino', 'luego', 'antes', 'despues', 'después',
  'mientras', 'aunque', 'durante', 'mediante', 'hacia', 'cada', 'parte', 'caso', 'pais', 'país',
  'argentina', 'argentino', 'argentinos', 'nacional', 'gobierno', 'personas', 'millones', 'tras'
]);

const DEFAULT_FILTROS = {
  q: '',
  provincia: '',
  categoria: '',
  desde: '',
  hasta: '',
  horas: '',
  nivel: '',
  rigor: '',
  medio_id: '',
  orden: 'cobertura',
  solo_contrastadas: false,
  acceso_libre: false,
  ocultar_gacetillas: true
};

function normalizarGuardados(raw) {
  if (!Array.isArray(raw)) return [];
  const ids = raw
    .map(x => (x && typeof x === 'object' ? x.id : x))
    .filter(id => id !== null && id !== undefined && String(id).trim() !== '');
  return [...new Set(ids.map(String))].slice(0, 60);
}

const state = {
  tab: 'Historias',
  filtros: { ...DEFAULT_FILTROS },
  silenciados: cargarJson(STORAGE_MUTED, []),
  guardados: normalizarGuardados(cargarJson(STORAGE_SAVED, [])),
  guardadosDetalle: new Map(),
  presets: cargarJson(STORAGE_PRESETS, []),
  catalogo: { fuentes: [], jurisdicciones: [], categorias: [] },
  historiasRaw: [],
  historiasVisibles: [],
  historiaActiva: null,
  pagina: 1,
  limit: 25,
  total: 0,
  claveFiltros: '',
  kioscoMedioId: '',
  kioscoIncluirOpinion: false
};

const $ = sel => document.querySelector(sel);

function cargarJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function guardarJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Almacenamiento lleno o modo privado restringido
  }
}

// Decodifica entidades HTML comunes/numéricas (ej. &#124;) ANTES de escapar para XSS-safety
function decodeEntities(str = '') {
  const named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
  return String(str)
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gi, m => named[m.toLowerCase()] || m);
}

function escapeHtml(str = '') {
  return decodeEntities(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

function resaltarTexto(texto = '', query = '') {
  const limpio = decodeEntities(texto);
  const q = query.trim();
  if (!q || q.length < 2) return escapeHtml(limpio);
  const escapedRe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escapedRe})`, 'gi');
  return limpio
    .split(re)
    .map((parte, i) => (i % 2 === 1 ? `<mark>${escapeHtml(parte)}</mark>` : escapeHtml(parte)))
    .join('');
}

function tiempoRelativo(iso) {
  if (!iso) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'Recién';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `Hace ${hrs} h`;
  const dias = Math.floor(hrs / 24);
  if (dias < 7) return `Hace ${dias} d`;
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
}

function formatoHora(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatoFecha(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function aplicarTema(tema) {
  const valido = ['papel', 'sepia', 'noche'].includes(tema) ? tema : 'papel';
  document.documentElement.dataset.theme = valido;
  const colores = { papel: '#F7F5F0', sepia: '#F2EBD9', noche: '#141413' };
  const meta = $('#metaThemeColor');
  if (meta) meta.setAttribute('content', colores[valido]);
  document.querySelectorAll('[data-theme-opt]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeOpt === valido);
  });
  try { localStorage.setItem(STORAGE_THEME, valido); } catch {}
}

function abrirNotaOriginal(nota, contexto) {
  const payload = JSON.stringify({
    contenido_id: nota.id,
    historia_id: contexto.historiaId || null,
    origen_pantalla: contexto.pantalla,
    posicion_en_lista: contexto.posicion
  });
  if (navigator.sendBeacon) {
    navigator.sendBeacon('/api/outbound', new Blob([payload], { type: 'application/json' }));
  }

  try {
    const u = new URL(nota.url_original);
    if (nota.fuentes?.acepta_utm !== false) {
      u.searchParams.set('utm_source', 'radar_ar');
      u.searchParams.set('utm_medium', 'referral');
      u.searchParams.set('utm_campaign', contexto.pantalla);
    }
    window.open(u.toString(), '_blank', 'noopener');
  } catch {
    window.open(nota.url_original, '_blank', 'noopener');
  }
}

function badgeVerificacion(nivel) {
  const textos = {
    documentado: 'Documentado',
    contrastado: 'Contrastado',
    fuente_unica: 'Fuente única'
  };
  return `<span class="badge badge-${escapeHtml(nivel)}">${textos[nivel] || escapeHtml(nivel)}</span>`;
}

function estaGuardada(id) {
  return state.guardados.some(x => String(x) === String(id));
}

function toggleGuardarHistoria(historia) {
  if (!historia?.id) return;
  const id = String(historia.id);
  if (estaGuardada(id)) {
    state.guardados = state.guardados.filter(x => String(x) !== id);
    state.guardadosDetalle.delete(id);
  } else {
    state.guardados = [id, ...state.guardados.filter(x => String(x) !== id)].slice(0, 60);
    state.guardadosDetalle.set(id, historia);
  }
  guardarJson(STORAGE_SAVED, state.guardados);
  actualizarContadoresGuardados();
  if (state.tab === 'Guardados') renderGuardados();
  if (state.tab === 'Historias') renderPortada();
  if (String(state.historiaActiva?.id) === id) {
    $('#btnGuardarModal').textContent = estaGuardada(id) ? 'Guardada ✓' : 'Guardar';
  }
}

function actualizarContadoresGuardados() {
  const n = state.guardados.length;
  ['#badgeGuardadosDesk', '#badgeGuardadosMob'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    el.textContent = String(n);
    el.classList.toggle('hidden', n === 0);
  });
}

// ===== URL Sync =====
function leerFiltrosDesdeUrl() {
  const p = new URLSearchParams(window.location.search);
  state.filtros.q = p.get('q') || '';
  state.filtros.provincia = p.get('provincia') || '';
  state.filtros.categoria = p.get('categoria') || '';
  state.filtros.desde = p.get('desde') || '';
  state.filtros.hasta = p.get('hasta') || '';
  state.filtros.horas = p.get('horas') || '';
  state.filtros.nivel = p.get('nivel') || '';
  state.filtros.rigor = p.get('rigor') || '';
  state.filtros.medio_id = p.get('medio') || '';
  state.filtros.orden = p.get('orden') || 'cobertura';
  state.filtros.solo_contrastadas = p.get('contrastadas') === '1';
  state.filtros.acceso_libre = p.get('libre') === '1';
  if (p.get('gacetillas') === '1') state.filtros.ocultar_gacetillas = false;
  const pag = Math.floor(Number(p.get('page')) || 1);
  state.pagina = Number.isFinite(pag) && pag > 0 ? Math.min(pag, 200) : 1;
}

function sincronizarUrl() {
  const f = state.filtros;
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.provincia) p.set('provincia', f.provincia);
  if (f.categoria) p.set('categoria', f.categoria);
  if (f.desde) p.set('desde', f.desde);
  if (f.hasta) p.set('hasta', f.hasta);
  if (f.horas) p.set('horas', f.horas);
  if (f.nivel) p.set('nivel', f.nivel);
  if (f.rigor) p.set('rigor', f.rigor);
  if (f.medio_id) p.set('medio', f.medio_id);
  if (f.orden && f.orden !== 'cobertura') p.set('orden', f.orden);
  if (f.solo_contrastadas) p.set('contrastadas', '1');
  if (f.acceso_libre) p.set('libre', '1');
  if (!f.ocultar_gacetillas) p.set('gacetillas', '1');
  if (state.pagina > 1) p.set('page', String(state.pagina));
  const qs = p.toString();
  const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  window.history.replaceState(null, '', next);
}

function sincronizarControlesUI() {
  const f = state.filtros;
  $('#inputBusquedaRapida').value = f.q;
  $('#btnLimpiarBusqueda').classList.toggle('hidden', !f.q);
  $('#selHoras').value = f.horas;
  $('#selOrden').value = f.orden;

  $('#toggleContrastadas').classList.toggle('active', f.solo_contrastadas);
  $('#toggleContrastadas').setAttribute('aria-pressed', String(f.solo_contrastadas));

  $('#toggleAccesoLibre').classList.toggle('active', f.acceso_libre);
  $('#toggleAccesoLibre').setAttribute('aria-pressed', String(f.acceso_libre));

  $('#toggleSinGacetillas').classList.toggle('active', f.ocultar_gacetillas);
  $('#toggleSinGacetillas').setAttribute('aria-pressed', String(f.ocultar_gacetillas));

  $('#fQuery').value = f.q;
  $('#fProvincia').value = f.provincia;
  $('#fCategoria').value = f.categoria;
  $('#fNivel').value = f.nivel;
  $('#fRigor').value = f.rigor;
  $('#fDesde').value = f.desde;
  $('#fHasta').value = f.hasta;
  $('#fMedioIncluir').value = f.medio_id;
  $('#fSoloContrastadas').checked = f.solo_contrastadas;
  $('#fAccesoLibre').checked = f.acceso_libre;
  $('#fOcultarGacetillas').checked = f.ocultar_gacetillas;

  document.querySelectorAll('#barraCategorias .section-tab').forEach(btn => {
    const sel = (btn.dataset.cat || '') === f.categoria;
    btn.classList.toggle('active', sel);
    btn.setAttribute('aria-selected', String(sel));
    btn.tabIndex = sel ? 0 : -1;
  });

  // Contar filtros avanzados activos
  let avanzados = 0;
  if (f.provincia) avanzados++;
  if (f.nivel) avanzados++;
  if (f.rigor) avanzados++;
  if (f.medio_id) avanzados++;
  if (f.desde || f.hasta) avanzados++;
  if (state.silenciados.length) avanzados++;
  const badge = $('#badgeFiltros');
  badge.textContent = String(avanzados);
  badge.classList.toggle('hidden', avanzados === 0);
}

// ===== Filtros locales (solo medios silenciados por el lector) =====
// Rigor, medio, acceso libre, nivel, orden y window temporal se filtran en SQL
function aplicarFiltrosLocales(historias) {
  const mutedSet = new Set(state.silenciados.map(Number));
  if (!mutedSet.size) return historias;

  return historias
    .map(h => ({
      ...h,
      historia_contenidos: (h.historia_contenidos || []).filter(hc => {
        const fid = hc.contenidos?.fuentes?.id;
        return !mutedSet.has(Number(fid));
      })
    }))
    .filter(h => h.historia_contenidos.length > 0);
}

function mediosUnicosDeHistoria(h) {
  const mapa = new Map();
  for (const hc of h.historia_contenidos || []) {
    const f = hc.contenidos?.fuentes;
    if (f?.nombre && !mapa.has(f.nombre)) mapa.set(f.nombre, f);
  }
  return Array.from(mapa.values());
}

function renderChipsActivos() {
  const cont = $('#chipsActivos');
  const f = state.filtros;
  const chips = [];

  if (f.q) chips.push({ key: 'q', label: `Búsqueda: "${f.q}"` });
  if (f.provincia) {
    const p = state.catalogo.jurisdicciones.find(j => j.id === f.provincia);
    chips.push({ key: 'provincia', label: `Provincia: ${p ? p.nombre : f.provincia}` });
  }
  if (f.categoria) {
    const c = state.catalogo.categorias.find(x => x.slug === f.categoria);
    chips.push({ key: 'categoria', label: `Sección: ${c ? c.nombre : f.categoria}` });
  }
  if (f.medio_id) {
    const m = state.catalogo.fuentes.find(x => String(x.id) === String(f.medio_id));
    chips.push({ key: 'medio_id', label: `Medio: ${m ? m.nombre : f.medio_id}` });
  }
  if (f.nivel) chips.push({ key: 'nivel', label: `Verificación: ${f.nivel.replace('_', ' ')}` });
  if (f.rigor) chips.push({ key: 'rigor', label: `Fuente Nivel ${f.rigor}` });
  if (f.horas) chips.push({ key: 'horas', label: `Últimas ${f.horas} hs` });
  if (f.desde || f.hasta) chips.push({ key: 'fechas', label: `${f.desde || '...'} a ${f.hasta || 'hoy'}` });
  if (f.solo_contrastadas) chips.push({ key: 'solo_contrastadas', label: 'Solo 2+ fuentes' });
  if (f.acceso_libre) chips.push({ key: 'acceso_libre', label: 'Acceso libre' });
  if (state.silenciados.length) chips.push({ key: 'silenciados', label: `${state.silenciados.length} medio(s) silenciado(s)` });

  if (!chips.length) {
    cont.classList.add('hidden');
    cont.innerHTML = '';
    return;
  }

  cont.classList.remove('hidden');
  cont.innerHTML = `<span class="bar-label">Activos:</span>` +
    chips.map(c => `
      <span class="active-chip">
        ${escapeHtml(c.label)}
        <button type="button" class="chip-x" data-clear-key="${escapeHtml(c.key)}" aria-label="Quitar ${escapeHtml(c.label)}">✕</button>
      </span>
    `).join('') +
    `<button type="button" class="chip-clear-all" id="btnQuitarTodosChips">Limpiar todo</button>`;

  cont.querySelectorAll('[data-clear-key]').forEach(btn => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.clearKey;
      if (k === 'fechas') {
        state.filtros.desde = '';
        state.filtros.hasta = '';
      } else if (k === 'silenciados') {
        state.silenciados = [];
        guardarJson(STORAGE_MUTED, []);
        renderListaSilenciarMedios();
      } else if (typeof DEFAULT_FILTROS[k] === 'boolean') {
        state.filtros[k] = false;
      } else {
        state.filtros[k] = '';
      }
      cargarHistorias();
    });
  });

  $('#btnQuitarTodosChips')?.addEventListener('click', limpiarTodosFiltros);
}

function renderPresets() {
  const cont = $('#barraEdiciones');
  if (!state.presets.length) {
    cont.classList.add('hidden');
    cont.innerHTML = '';
    return;
  }
  cont.classList.remove('hidden');
  cont.innerHTML = `<span class="bar-label">Mi edición:</span>` +
    state.presets.map((p, i) => `
      <span class="preset-chip">
        <button type="button" class="preset-apply" data-preset-idx="${i}">${escapeHtml(p.nombre)}</button>
        <button type="button" class="preset-del" data-preset-del="${i}" aria-label="Borrar ${escapeHtml(p.nombre)}">✕</button>
      </span>
    `).join('');

  cont.querySelectorAll('[data-preset-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = state.presets[Number(btn.dataset.presetIdx)];
      if (!preset) return;
      state.filtros = { ...DEFAULT_FILTROS, ...preset.filtros };
      cargarHistorias();
    });
  });

  cont.querySelectorAll('[data-preset-del]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.presets.splice(Number(btn.dataset.presetDel), 1);
      guardarJson(STORAGE_PRESETS, state.presets);
      renderPresets();
    });
  });
}

function renderTrending(historias) {
  const cont = $('#barraTrending');
  if (!historias.length || state.filtros.q) {
    cont.classList.add('hidden');
    return;
  }
  const freq = new Map();
  for (const h of historias) {
    const texto = decodeEntities(h.titulo_neutral || '');
    const tokens = texto.match(/[A-ZÁÉÍÓÚÑa-záéíóúñ]{4,}/g) || [];
    const vistos = new Set();
    for (const raw of tokens) {
      const norm = raw.toLowerCase();
      if (STOPWORDS_ES.has(norm) || vistos.has(norm)) continue;
      vistos.add(norm);
      const actual = freq.get(norm) || { label: raw, count: 0 };
      actual.count += Math.max(1, Number(h.fuentes_independientes_n) || 1);
      if (/^[A-ZÁÉÍÓÚÑ]/.test(raw) && !/^[A-ZÁÉÍÓÚÑ]/.test(actual.label)) actual.label = raw;
      freq.set(norm, actual);
    }
  }

  const top = Array.from(freq.values())
    .filter(x => x.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 7);

  if (!top.length) {
    cont.classList.add('hidden');
    return;
  }

  cont.classList.remove('hidden');
  cont.innerHTML = `<span class="bar-label">En foco:</span>` +
    top.map(t => `<button type="button" class="trending-chip" data-trend="${escapeHtml(t.label)}">${escapeHtml(t.label)}</button>`).join('');

  cont.querySelectorAll('[data-trend]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filtros.q = btn.dataset.trend;
      cargarHistorias();
    });
  });
}

// ===== Renderizado de Tarjetas y Portada =====
function renderTarjetaHistoria(h, idx) {
  const medios = mediosUnicosDeHistoria(h);
  const visibles = medios.slice(0, 4);
  const extras = medios.length - visibles.length;
  const tieneLibre = (h.historia_contenidos || []).some(hc => !hc.contenidos?.fuentes?.requiere_suscripcion);
  const extracto = h.historia_contenidos?.[0]?.contenidos?.extracto_publico || '';
  const guardada = estaGuardada(h.id);

  return `
    <article class="story-card" data-historia-idx="${idx}">
      <div class="card-top">
        <div class="meta-row">
          <span class="cat-label">${escapeHtml(h.categorias?.nombre || 'General')}</span>
          <span>·</span>
          <span>${escapeHtml(h.jurisdicciones?.nombre || 'Argentina')}</span>
          <span>·</span>
          <span>${tiempoRelativo(h.ultima_actualizacion)}</span>
        </div>
        <button type="button" class="btn-bookmark ${guardada ? 'saved' : ''}" data-save-idx="${idx}" aria-label="${guardada ? 'Quitar de guardados' : 'Guardar historia'}">
          ${guardada ? 'Guardada' : 'Guardar'}
        </button>
      </div>

      <div class="meta-row">
        ${badgeVerificacion(h.nivel_verificacion)}
        ${tieneLibre ? '<span class="badge badge-libre">Acceso libre</span>' : '<span class="badge badge-paywall">Suscripción</span>'}
        ${h.es_gacetilla_masiva ? '<span class="badge badge-alerta">Gacetilla</span>' : ''}
      </div>

      <h3 class="story-title" data-open-idx="${idx}">${resaltarTexto(h.titulo_neutral, state.filtros.q)}</h3>

      ${extracto ? `<p class="story-excerpt">${resaltarTexto(extracto, state.filtros.q)}</p>` : ''}

      <div class="sources-strip">
        ${visibles.map(m => `<span class="source-pill">${escapeHtml(m.nombre)}</span>`).join('')}
        ${extras > 0 ? `<span class="source-pill source-pill-more">+${extras}</span>` : ''}
      </div>

      <div class="card-foot">
        <span>${h.fuentes_independientes_n} fuente(s) indep. · ${h.historia_contenidos.length} nota(s)</span>
        <button type="button" class="btn-compare-link" data-open-idx="${idx}">Comparar →</button>
      </div>
    </article>
  `;
}

function renderPaginacion() {
  const paginas = Math.max(1, Math.ceil(state.total / state.limit));
  if (paginas === 1 && state.pagina <= 1) return '';
  const desde = state.total ? (state.pagina - 1) * state.limit + 1 : 0;
  const hasta = Math.min(state.pagina * state.limit, state.total);
  return `
    <nav class="paginacion" aria-label="Paginación de historias">
      <button type="button" class="btn-ghost-sm" data-page="${state.pagina - 1}" ${state.pagina <= 1 ? 'disabled' : ''}>← Anterior</button>
      <span>${desde}–${hasta} de ${state.total} historias · Página ${state.pagina} de ${paginas}</span>
      <button type="button" class="btn-ghost-sm" data-page="${state.pagina + 1}" ${state.pagina >= paginas ? 'disabled' : ''}>Siguiente →</button>
    </nav>
  `;
}

function renderPortada() {
  const cont = $('#contenidoPortada');
  const resBar = $('#resumenResultados');
  const historias = state.historiasVisibles;

  if (!historias.length) {
    resBar.innerHTML = '<span>0 historias encontradas</span>';
    cont.innerHTML = `
      <div class="empty-state">
        <h3>No hay historias para estos filtros</h3>
        <p>Probá ampliando la ventana temporal, cambiando la palabra clave o limpiando los filtros activos.</p>
        <button type="button" class="btn-editorial" id="btnResetVacio">Restablecer filtros</button>
      </div>
    `;
    $('#btnResetVacio')?.addEventListener('click', limpiarTodosFiltros);
    return;
  }

  const totalNotas = historias.reduce((acc, h) => acc + (h.historia_contenidos?.length || 0), 0);
  resBar.innerHTML = `
    <span>Mostrando <strong>${historias.length}</strong> historia(s) · <strong>${totalNotas}</strong> publicación(es) enlazadas</span>
    <span>Clic en cualquier titular para comparar coberturas</span>
  `;

  const modoPortada = !state.filtros.q && !state.filtros.provincia && !state.filtros.medio_id && historias.length >= 4;

  let html = '';

  if (modoPortada) {
    const lead = historias[0];
    const leadMedios = mediosUnicosDeHistoria(lead);
    const analisisLead = Array.isArray(lead.analisis_comparativos) ? lead.analisis_comparativos[0] : lead.analisis_comparativos;
    const consensoLead = analisisLead?.consenso_factico?.[0]?.afirmacion || '';

    // Seleccionar hasta 3 titulares de medios distintos para el contraste inmediato
    const vistos = new Set();
    const previewNotas = [];
    for (const hc of lead.historia_contenidos || []) {
      const c = hc.contenidos;
      const nom = c?.fuentes?.nombre;
      if (c?.titular && nom && !vistos.has(nom)) {
        vistos.add(nom);
        previewNotas.push({ medio: nom, titular: c.titular });
      }
      if (previewNotas.length >= 3) break;
    }

    // Columna lateral: las 6 más recientes (excluyendo la principal)
    const wire = historias
      .slice(1)
      .map((h, i) => ({ h, origIdx: i + 1 }))
      .sort((a, b) => new Date(b.h.ultima_actualizacion) - new Date(a.h.ultima_actualizacion))
      .slice(0, 6);

    const guardadaLead = estaGuardada(lead.id);

    html += `
      <section class="frontpage-hero" aria-label="Destacadas de portada">
        <article class="lead-story">
          <div class="lead-kicker-row">
            <div class="meta-row">
              <span class="cat-label">${escapeHtml(lead.categorias?.nombre || 'Portada')}</span>
              <span>·</span>
              <span>${escapeHtml(lead.jurisdicciones?.nombre || 'Argentina')}</span>
              <span>·</span>
              ${badgeVerificacion(lead.nivel_verificacion)}
              <span>·</span>
              <span>${tiempoRelativo(lead.ultima_actualizacion)}</span>
            </div>
            <button type="button" class="btn-bookmark ${guardadaLead ? 'saved' : ''}" data-save-idx="0">
              ${guardadaLead ? 'Guardada' : 'Guardar'}
            </button>
          </div>

          <h2 class="lead-title" data-open-idx="0">${escapeHtml(lead.titulo_neutral)}</h2>

          ${consensoLead ? `<p class="lead-summary">${escapeHtml(consensoLead)}</p>` : ''}

          ${previewNotas.length ? `
            <div class="headline-compare-box">
              <p class="compare-box-label">Cómo lo titulan distintos medios</p>
              <ul class="compare-preview-list">
                ${previewNotas.map(n => `
                  <li>
                    <span class="compare-preview-source">${escapeHtml(n.medio)}</span>
                    ${escapeHtml(n.titular)}
                  </li>
                `).join('')}
              </ul>
            </div>
          ` : ''}

          <div class="sources-strip">
            ${leadMedios.slice(0, 6).map(m => `<span class="source-pill">${escapeHtml(m.nombre)}</span>`).join('')}
            ${leadMedios.length > 6 ? `<span class="source-pill source-pill-more">+${leadMedios.length - 6}</span>` : ''}
          </div>

          <div class="card-foot">
            <span>${lead.fuentes_independientes_n} fuentes independientes · ${lead.historia_contenidos.length} publicaciones</span>
            <button type="button" class="btn-primary" data-open-idx="0">Comparar cobertura (${lead.historia_contenidos.length}) →</button>
          </div>
        </article>

        <aside class="wire-column" aria-label="Últimas actualizaciones">
          <div class="wire-header">
            <span class="live-dot" aria-hidden="true"></span>
            <h2>Últimas actualizaciones</h2>
          </div>
          <ul class="wire-list">
            ${wire.map(({ h, origIdx }) => `
              <li class="wire-item" data-open-idx="${origIdx}">
                <div class="wire-meta">
                  <span class="wire-time">${formatoHora(h.ultima_actualizacion)}</span>
                  <span>·</span>
                  <span>${escapeHtml(h.jurisdicciones?.nombre || 'Argentina')}</span>
                  <span>·</span>
                  <span>${h.historia_contenidos.length} nota(s)</span>
                </div>
                <p class="wire-title">${escapeHtml(h.titulo_neutral)}</p>
              </li>
            `).join('')}
          </ul>
        </aside>
      </section>

      <div class="section-divider">
        <h2>Más historias del día</h2>
        <span class="meta-row">${historias.length - 1} coberturas</span>
      </div>
      <section class="story-grid">
        ${historias.slice(1).map((h, i) => renderTarjetaHistoria(h, i + 1)).join('')}
      </section>
    `;
  } else {
    html += `
      <section class="story-grid">
        ${historias.map((h, i) => renderTarjetaHistoria(h, i)).join('')}
      </section>
    `;
  }

  html += renderPaginacion();
  cont.innerHTML = html;

  cont.querySelectorAll('[data-page]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = Number(btn.dataset.page);
      if (Number.isInteger(p) && p >= 1 && p !== state.pagina) {
        state.pagina = p;
        cargarHistorias();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });

  cont.querySelectorAll('[data-open-idx]').forEach(el => {
    el.addEventListener('click', () => {
      const h = state.historiasVisibles[Number(el.dataset.openIdx)];
      if (h) abrirModalHistoria(h);
    });
  });

  cont.querySelectorAll('[data-save-idx]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const h = state.historiasVisibles[Number(btn.dataset.saveIdx)];
      if (h) toggleGuardarHistoria(h);
    });
  });
}

// ===== Drawer Comparador =====
function abrirModalHistoria(h) {
  state.historiaActiva = h;
  $('#modalTitulo').textContent = decodeEntities(h.titulo_neutral);
  $('#btnGuardarModal').textContent = estaGuardada(h.id) ? 'Guardada ✓' : 'Guardar';
  $('#btnCopiarHistoria').textContent = 'Copiar enlace';

  renderContenidoModal(h, { soloLibre: false, sinReplicas: false });
  $('#modalHistoria').showModal();
}

function renderContenidoModal(h, opts) {
  const analisis = Array.isArray(h.analisis_comparativos)
    ? h.analisis_comparativos[0]
    : h.analisis_comparativos;

  const todasNotas = (h.historia_contenidos || []).map(hc => ({
    ...hc.contenidos,
    es_replica: hc.es_replica
  }));

  const notasFiltradas = todasNotas.filter(n => {
    if (opts.soloLibre && n.fuentes?.requiere_suscripcion) return false;
    if (opts.sinReplicas && n.es_replica) return false;
    return true;
  });

  let html = `
    <div class="meta-row">
      ${badgeVerificacion(h.nivel_verificacion)}
      <span>${escapeHtml(h.jurisdicciones?.nombre || 'Argentina')}</span>
      <span>·</span>
      <span>${escapeHtml(h.categorias?.nombre || 'General')}</span>
      <span>·</span>
      <span>Actualizado ${formatoFecha(h.ultima_actualizacion)}</span>
    </div>
  `;

  if (h.es_gacetilla_masiva) {
    html += `<div class="bloque-analisis"><strong>Aviso de origen:</strong> varios medios publicaron texto muy similar o proveniente de la misma gacetilla. No se genera consenso fáctico.</div>`;
  }

  if (analisis?.es_causa_penal_sin_condena) {
    html += `<div class="bloque-analisis"><strong>Causa judicial en trámite:</strong> información presentada bajo principio de inocencia y atribución explícita de fuente (Doctrina Campillay).</div>`;
  }

  if (analisis && analisis.consenso_factico?.length && h.fuentes_independientes_n >= 2) {
    html += `
      <section class="bloque-analisis">
        <h4>Consenso fáctico (2+ fuentes independientes)</h4>
        <ul>${analisis.consenso_factico.map(c => `<li>${escapeHtml(c.afirmacion)}</li>`).join('')}</ul>
      </section>
    `;

    if (analisis.diferencias_enfoque?.length) {
      const mapaMedios = new Map(todasNotas.map(n => [Number(n.id), n.fuentes?.nombre || 'Medio']));
      const etiquetasTipo = {
        oficial_unica: 'fuente oficial única',
        voces_multiples: 'voces múltiples',
        documento_publico: 'documento público',
        fuentes_anonimas: 'fuentes anónimas',
        sin_fuente_explicita: 'sin fuente explícita'
      };
      html += `
        <section class="bloque-analisis">
          <h4>Diferencias de enfoque</h4>
          <ul>${analisis.diferencias_enfoque.map(d => {
            const medio = mapaMedios.get(Number(d.fuente_id));
            const texto = d.foco_titular || d.descripcion || d.enfoque || '';
            const tipo = etiquetasTipo[d.tipo_fuentes_citadas] ? ` (${etiquetasTipo[d.tipo_fuentes_citadas]})` : '';
            return `<li>${medio ? `<strong>${escapeHtml(medio)}:</strong> ` : ''}${escapeHtml(texto)}${escapeHtml(tipo)}</li>`;
          }).join('')}</ul>
        </section>
      `;
    }

    if (analisis.datos_exclusivos_o_discrepancias?.length) {
      html += `
        <section class="bloque-analisis">
          <h4>Discrepancias o datos exclusivos</h4>
          <ul>${analisis.datos_exclusivos_o_discrepancias.map(d => `<li>${escapeHtml(d.descripcion)}</li>`).join('')}</ul>
        </section>
      `;
    }
  }

  html += `
    <div class="drawer-subtools">
      <h4>Titulares originales (${notasFiltradas.length} de ${todasNotas.length})</h4>
      <div class="quick-toggles">
        <button type="button" id="modalFiltroLibre" class="pill-toggle ${opts.soloLibre ? 'active' : ''}">Solo acceso libre</button>
        <button type="button" id="modalFiltroReplicas" class="pill-toggle ${opts.sinReplicas ? 'active' : ''}">Sin réplicas</button>
      </div>
    </div>
  `;

  if (!notasFiltradas.length) {
    html += `<div class="empty-state"><p>No hay artículos que cumplan este subfiltro dentro de esta historia.</p></div>`;
  } else {
    html += notasFiltradas.map((n, pos) => `
      <article class="medio-item">
        <div class="meta-row">
          <strong>${escapeHtml(n.fuentes?.nombre || 'Medio')}</strong>
          <span class="badge badge-fuente_unica">Nivel ${escapeHtml(n.fuentes?.nivel_rigor || 'B')}</span>
          ${n.fuentes?.requiere_suscripcion
            ? '<span class="badge badge-paywall">Suscripción</span>'
            : '<span class="badge badge-libre">Acceso libre</span>'}
          ${n.es_replica ? '<span class="badge badge-alerta">Texto similar / Réplica</span>' : ''}
          <span>${formatoFecha(n.publicado_en)}</span>
        </div>
        <h5 class="medio-item-title">${escapeHtml(n.titular)}</h5>
        ${n.extracto_publico ? `<p class="medio-item-excerpt">${escapeHtml(n.extracto_publico)}</p>` : ''}
        <div>
          <button type="button" class="btn-editorial" data-open-nota="${pos}">
            Leer en ${escapeHtml(n.fuentes?.nombre || 'el medio')} ↗
          </button>
        </div>
      </article>
    `).join('');
  }

  const body = $('#modalContenido');
  body.innerHTML = html;

  $('#modalFiltroLibre')?.addEventListener('click', () => {
    renderContenidoModal(h, { ...opts, soloLibre: !opts.soloLibre });
  });
  $('#modalFiltroReplicas')?.addEventListener('click', () => {
    renderContenidoModal(h, { ...opts, sinReplicas: !opts.sinReplicas });
  });

  body.querySelectorAll('[data-open-nota]').forEach(btn => {
    const pos = Number(btn.dataset.openNota);
    btn.addEventListener('click', () => abrirNotaOriginal(notasFiltradas[pos], {
      historiaId: h.id, pantalla: 'comparador', posicion: pos + 1
    }));
  });
}

// ===== Catálogo, Federal, Kiosco y Guardados =====
function renderBarraCategorias() {
  const cont = $('#barraCategorias');
  const items = [{ slug: '', nombre: 'Todas' }, ...state.catalogo.categorias];
  cont.innerHTML = items.map(c => {
    const activo = (c.slug || '') === state.filtros.categoria;
    return `
      <button type="button" role="tab" aria-selected="${activo}" tabindex="${activo ? 0 : -1}"
        class="section-tab ${activo ? 'active' : ''}" data-cat="${escapeHtml(c.slug)}">
        ${escapeHtml(c.nombre)}
      </button>
    `;
  }).join('');

  const tabs = Array.from(cont.querySelectorAll('.section-tab'));
  const activar = btn => {
    state.filtros.categoria = btn.dataset.cat || '';
    tabs.forEach(t => {
      const sel = t === btn;
      t.classList.toggle('active', sel);
      t.setAttribute('aria-selected', String(sel));
      t.tabIndex = sel ? 0 : -1;
    });
    cambiarTab('Historias');
    cargarHistorias();
  };

  tabs.forEach((btn, idx) => {
    btn.addEventListener('click', () => activar(btn));
    btn.addEventListener('keydown', e => {
      let next = null;
      if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      activar(tabs[next]);
      tabs[next].focus();
    });
  });
}

function renderListaSilenciarMedios() {
  const cont = $('#listaSilenciarMedios');
  const mutedSet = new Set(state.silenciados.map(Number));
  cont.innerHTML = state.catalogo.fuentes.map(f => `
    <label class="check-row">
      <input type="checkbox" value="${f.id}" ${mutedSet.has(Number(f.id)) ? 'checked' : ''} />
      <span>${escapeHtml(f.nombre)}</span>
    </label>
  `).join('');
}

function renderFederal() {
  const cont = $('#vistaFederal');
  const conteoPorProv = new Map();
  for (const h of state.historiasRaw) {
    const id = h.jurisdicciones?.id;
    if (id) conteoPorProv.set(id, (conteoPorProv.get(id) || 0) + 1);
  }

  const porRegion = new Map();
  for (const j of state.catalogo.jurisdicciones) {
    const reg = j.region || 'Otras';
    if (!porRegion.has(reg)) porRegion.set(reg, []);
    porRegion.get(reg).push(j);
  }

  let html = `
    <div class="view-header">
      <h2>Explorador Federal (24 Jurisdicciones INDEC)</h2>
      <p>Elegí una provincia o CABA para filtrar en Portada las coberturas vinculadas a esa jurisdicción.</p>
    </div>
  `;

  for (const [region, lista] of porRegion.entries()) {
    html += `
      <section class="region-block">
        <h3 class="region-title">${escapeHtml(region)}</h3>
        <div class="prov-grid">
          ${lista.map(j => {
            const n = conteoPorProv.get(j.id) || 0;
            return `
              <button type="button" class="prov-btn" data-prov="${escapeHtml(j.id)}">
                <strong>${escapeHtml(j.nombre)}</strong>
                <span class="prov-count">${n > 0 ? `${n} historia(s) activa(s)` : 'Explorar cobertura'}</span>
              </button>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  cont.innerHTML = html;
  cont.querySelectorAll('[data-prov]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filtros.provincia = btn.dataset.prov;
      cambiarTab('Historias');
      cargarHistorias();
    });
  });
}

function renderKiosco() {
  const cont = $('#vistaKiosco');
  cont.innerHTML = `
    <div class="view-header">
      <h2>Kiosco de Medios (Lista Blanca Auditada)</h2>
      <p>Elegí un medio para ver sus últimas publicaciones indexadas o filtrar la portada solo con historias que cubra ese medio.</p>
    </div>

    <section class="kiosco-grid">
      ${state.catalogo.fuentes.map(f => `
        <article class="kiosco-card ${String(f.id) === String(state.kioscoMedioId) ? 'selected' : ''}">
          <div>
            <div class="meta-row">
              <span class="badge badge-fuente_unica">Nivel ${escapeHtml(f.nivel_rigor)}</span>
              ${f.requiere_suscripcion
                ? '<span class="badge badge-paywall">Suscripción</span>'
                : '<span class="badge badge-libre">Acceso libre</span>'}
              <span>${escapeHtml(f.tipo_fuente || 'medio')}</span>
            </div>
            <h3>${escapeHtml(f.nombre)}</h3>
            <span class="kiosco-domain">${escapeHtml(f.dominio || '')}</span>
          </div>
          <div class="kiosco-actions">
            <button type="button" class="btn-editorial" data-kiosco-ver="${f.id}">Últimas notas</button>
            <button type="button" class="btn-ghost-sm" data-kiosco-portada="${f.id}">Ver en portada</button>
          </div>
        </article>
      `).join('')}
    </section>

    <div id="zonaNotasKiosco"></div>
  `;

  cont.querySelectorAll('[data-kiosco-ver]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.kioscoMedioId = btn.dataset.kioscoVer;
      renderKiosco();
      cargarNotasKiosco();
    });
  });

  cont.querySelectorAll('[data-kiosco-portada]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filtros.medio_id = btn.dataset.kioscoPortada;
      cambiarTab('Historias');
      cargarHistorias();
    });
  });

  if (state.kioscoMedioId) cargarNotasKiosco();
}

async function cargarNotasKiosco() {
  const target = $('#zonaNotasKiosco');
  const medio = state.catalogo.fuentes.find(f => String(f.id) === String(state.kioscoMedioId));
  if (!target || !medio) return;

  target.innerHTML = `<div class="empty-state"><p>Cargando publicaciones de ${escapeHtml(medio.nombre)}...</p></div>`;

  let notas = [];
  try {
    const res = await fetch(
      `/api/kiosco?fuente_id=${encodeURIComponent(medio.id)}&incluir_opinion=${state.kioscoIncluirOpinion ? 'true' : 'false'}`
    );
    if (!res.ok) throw new Error(`Kiosco HTTP ${res.status}`);
    const data = await res.json();
    notas = data.notas || [];
  } catch {
    target.innerHTML = `<div class="empty-state"><h3>No se pudieron cargar las notas</h3><p>Verificá tu conexión e intentá nuevamente.</p></div>`;
    $('#btnToggleOpinionKiosco')?.addEventListener('click', () => {
      state.kioscoIncluirOpinion = !state.kioscoIncluirOpinion;
      cargarNotasKiosco();
    });
    return;
  }

  let html = `
    <div class="kiosco-feed-head">
      <h3>Últimas notas de ${escapeHtml(medio.nombre)} (${notas.length})</h3>
      <button type="button" id="btnToggleOpinionKiosco" class="pill-toggle ${state.kioscoIncluirOpinion ? 'active' : ''}">
        Incluir columnas de opinión
      </button>
    </div>
  `;

  if (!notas.length) {
    html += `<div class="empty-state"><p>Sin publicaciones recientes indexadas para este medio.</p></div>`;
  } else {
    html += `<div class="story-grid">` + notas.map((n, pos) => `
      <article class="story-card">
        <div class="meta-row">
          <span class="cat-label">${escapeHtml(n.categorias?.nombre || 'General')}</span>
          <span>·</span>
          <span>${escapeHtml(n.jurisdicciones?.nombre || 'Argentina')}</span>
          <span>·</span>
          <span>${formatoFecha(n.publicado_en)}</span>
        </div>
        <h3 class="story-title" data-kiosco-pos="${pos}">${escapeHtml(n.titular)}</h3>
        ${n.extracto_publico ? `<p class="story-excerpt">${escapeHtml(n.extracto_publico)}</p>` : ''}
        <div class="card-foot">
          <span>${n.fuentes?.requiere_suscripcion ? 'Suscripción' : 'Acceso libre'}</span>
          <button type="button" class="btn-compare-link" data-kiosco-pos="${pos}">Leer nota original ↗</button>
        </div>
      </article>
    `).join('') + `</div>`;
  }

  target.innerHTML = html;

  $('#btnToggleOpinionKiosco')?.addEventListener('click', () => {
    state.kioscoIncluirOpinion = !state.kioscoIncluirOpinion;
    cargarNotasKiosco();
  });

  target.querySelectorAll('[data-kiosco-pos]').forEach(el => {
    const pos = Number(el.dataset.kioscoPos);
    el.addEventListener('click', () => abrirNotaOriginal(notas[pos], {
      historiaId: null, pantalla: 'kiosco', posicion: pos + 1
    }));
  });
}

function renderGuardados() {
  const cont = $('#vistaGuardados');
  if (!state.guardados.length) {
    cont.innerHTML = `
      <div class="view-header">
        <h2>Tu lista de lectura</h2>
        <p>Las historias que guardes quedan almacenadas localmente en este navegador sin necesidad de cuenta.</p>
      </div>
      <div class="empty-state">
        <h3>Todavía no guardaste historias</h3>
        <p>Tocá el botón <strong>Guardar</strong> en cualquier historia de la Portada para leerla o compararla después.</p>
      </div>
    `;
    return;
  }

  cont.innerHTML = `
    <div class="view-header">
      <h2>Tu lista de lectura (${state.guardados.length})</h2>
      <p>Se guardan solo los identificadores en este dispositivo; el contenido se recarga desde la edición vigente.</p>
    </div>
    <section class="story-grid">
      ${state.guardados.map(id => {
        const h = state.guardadosDetalle.get(id);
        if (!h) {
          return `
            <article class="story-card">
              <div class="card-top"><span class="cat-label">Historia #${escapeHtml(id)}</span></div>
              <div class="empty-state"><p>Cargando historia...</p></div>
            </article>
          `;
        }
        return `
          <article class="story-card">
            <div class="card-top">
              <div class="meta-row">
                <span class="cat-label">${escapeHtml(h.categorias?.nombre || 'General')}</span>
                <span>·</span>
                <span>${escapeHtml(h.jurisdicciones?.nombre || 'Argentina')}</span>
              </div>
              <button type="button" class="btn-bookmark saved" data-del-saved="${escapeHtml(id)}">Quitar</button>
            </div>
            <div class="meta-row">${badgeVerificacion(h.nivel_verificacion)}</div>
            <h3 class="story-title" data-open-saved="${escapeHtml(id)}">${escapeHtml(h.titulo_neutral)}</h3>
            <div class="card-foot">
              <span>${h.fuentes_independientes_n} fuente(s) · ${formatoFecha(h.ultima_actualizacion)}</span>
              <button type="button" class="btn-compare-link" data-open-saved="${escapeHtml(id)}">Abrir comparador →</button>
            </div>
          </article>
        `;
      }).join('')}
    </section>
  `;

  cont.querySelectorAll('[data-open-saved]').forEach(el => {
    el.addEventListener('click', () => {
      const h = state.guardadosDetalle.get(el.dataset.openSaved);
      if (h) abrirModalHistoria(h);
    });
  });

  cont.querySelectorAll('[data-del-saved]').forEach(btn => {
    btn.addEventListener('click', () => {
      const h = state.guardadosDetalle.get(btn.dataset.delSaved) || { id: btn.dataset.delSaved };
      toggleGuardarHistoria(h);
    });
  });
}

async function hidratarGuardados() {
  const faltantes = state.guardados.filter(id => !state.guardadosDetalle.has(id));
  if (!faltantes.length) return;

  for (let i = 0; i < faltantes.length; i += 5) {
    const lote = faltantes.slice(i, i + 5);
    await Promise.all(lote.map(async id => {
      try {
        const res = await fetch(`/api/historias?historia_id=${encodeURIComponent(id)}&limit=1`);
        if (!res.ok) return;
        const data = await res.json();
        const h = (data.historias || [])[0];
        if (h?.id != null) state.guardadosDetalle.set(String(h.id), h);
      } catch {
        // Sin detalle por ahora; se reintenta en la próxima visita
      }
    }));
  }
  if (state.tab === 'Guardados') renderGuardados();
}

// ===== Carga de datos =====
async function cargarCatalogo() {
  const res = await fetch('/api/kiosco');
  if (!res.ok) throw new Error(`Catálogo HTTP ${res.status}`);
  const data = await res.json();
  state.catalogo = {
    fuentes: data.fuentes || [],
    jurisdicciones: data.jurisdicciones || [],
    categorias: data.categorias || []
  };

  const selProv = $('#fProvincia');
  for (const j of state.catalogo.jurisdicciones) {
    selProv.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(j.id)}">${escapeHtml(j.nombre)} (${escapeHtml(j.region)})</option>`);
  }
  const selCat = $('#fCategoria');
  for (const c of state.catalogo.categorias) {
    selCat.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.nombre)}</option>`);
  }
  const selMedio = $('#fMedioIncluir');
  for (const f of state.catalogo.fuentes) {
    selMedio.insertAdjacentHTML('beforeend', `<option value="${f.id}">${escapeHtml(f.nombre)} [Nivel ${escapeHtml(f.nivel_rigor)}]</option>`);
  }

  renderBarraCategorias();
  renderListaSilenciarMedios();
  renderKiosco();
}

async function cargarHistorias() {
  const clave = JSON.stringify([state.filtros, state.silenciados]);
  if (clave !== state.claveFiltros) {
    state.pagina = 1;
    state.claveFiltros = clave;
  }

  sincronizarControlesUI();
  sincronizarUrl();
  renderChipsActivos();

  const cont = $('#contenidoPortada');
  cont.innerHTML = '<div class="empty-state"><p>Actualizando portada editorial...</p></div>';

  const params = new URLSearchParams();
  const f = state.filtros;
  if (f.q) params.set('q', f.q);
  if (f.provincia) params.set('provincia', f.provincia);
  if (f.categoria) params.set('categoria', f.categoria);
  if (f.desde) params.set('desde', f.desde);
  if (f.hasta) params.set('hasta', f.hasta);
  if (f.horas) params.set('horas', f.horas);
  if (f.nivel) params.set('nivel', f.nivel);
  if (f.rigor) params.set('rigor', f.rigor);
  if (f.medio_id) params.set('medio_id', f.medio_id);
  if (f.acceso_libre) params.set('acceso_libre', 'true');
  if (f.orden) params.set('orden', f.orden);
  if (f.solo_contrastadas) params.set('solo_contrastadas', 'true');
  if (f.ocultar_gacetillas) params.set('ocultar_gacetillas', 'true');
  params.set('page', String(state.pagina));
  params.set('limit', String(state.limit));

  try {
    const res = await fetch(`/api/historias?${params.toString()}`);
    if (!res.ok) throw new Error(`Historias HTTP ${res.status}`);
    const data = await res.json();
    state.historiasRaw = data.historias || [];
    state.historiasVisibles = aplicarFiltrosLocales(state.historiasRaw);
    state.total = Number(data.total) || state.historiasVisibles.length;
    state.limit = Number(data.limit) || state.limit;
    state.pagina = Number(data.page) || state.pagina;

    for (const h of state.historiasRaw) {
      if (estaGuardada(h.id)) state.guardadosDetalle.set(String(h.id), h);
    }

    $('#alertaVeda').classList.toggle('hidden', !data.modo_veda);

    const ultimaIso = state.historiasRaw.reduce((max, h) => {
      return !max || new Date(h.ultima_actualizacion) > new Date(max) ? h.ultima_actualizacion : max;
    }, '');
    $('#estadoEdicion').textContent = `${state.catalogo.fuentes.length} medios activos · ${state.total} historias · ${ultimaIso ? `Actualizado ${tiempoRelativo(ultimaIso)}` : 'Edición al día'}`;

    renderTrending(state.historiasVisibles);
    renderPortada();
    renderFederal();
    if (state.tab === 'Guardados') renderGuardados();
  } catch {
    cont.innerHTML = '<div class="empty-state"><h3>No se pudo cargar la edición</h3><p>Verificá tu conexión e intentá nuevamente.</p></div>';
  }
}

function limpiarTodosFiltros() {
  state.filtros = { ...DEFAULT_FILTROS };
  state.silenciados = [];
  guardarJson(STORAGE_MUTED, []);
  renderListaSilenciarMedios();
  cargarHistorias();
}

function cambiarTab(nombre) {
  state.tab = nombre;
  ['Historias', 'Federal', 'Kiosco', 'Guardados', 'Transparencia'].forEach(t => {
    $(`#vista${t}`).classList.toggle('hidden', t !== nombre);
  });
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === nombre);
  });
  if (nombre === 'Guardados') {
    renderGuardados();
    hidratarGuardados();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ===== Eventos =====
function inicializarEventos() {
  // Fecha editorial del día
  $('#fechaEdicion').textContent = new Date().toLocaleDateString('es-AR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });

  // Selector de tema
  document.querySelectorAll('[data-theme-opt]').forEach(btn => {
    btn.addEventListener('click', () => aplicarTema(btn.dataset.themeOpt));
  });

  // Navegación
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => cambiarTab(btn.dataset.tab));
  });

  $('#brandHome').addEventListener('click', e => {
    e.preventDefault();
    cambiarTab('Historias');
  });

  // Búsqueda instantánea con debounce
  let timerBusqueda = null;
  $('#inputBusquedaRapida').addEventListener('input', e => {
    const val = e.target.value.trim();
    $('#btnLimpiarBusqueda').classList.toggle('hidden', !val);
    clearTimeout(timerBusqueda);
    timerBusqueda = setTimeout(() => {
      state.filtros.q = val;
      cargarHistorias();
    }, 320);
  });

  $('#btnLimpiarBusqueda').addEventListener('click', () => {
    state.filtros.q = '';
    cargarHistorias();
    $('#inputBusquedaRapida').focus();
  });

  $('#selHoras').addEventListener('change', e => {
    state.filtros.horas = e.target.value;
    cargarHistorias();
  });

  $('#selOrden').addEventListener('change', e => {
    state.filtros.orden = e.target.value;
    cargarHistorias();
  });

  $('#toggleContrastadas').addEventListener('click', () => {
    state.filtros.solo_contrastadas = !state.filtros.solo_contrastadas;
    cargarHistorias();
  });

  $('#toggleAccesoLibre').addEventListener('click', () => {
    state.filtros.acceso_libre = !state.filtros.acceso_libre;
    cargarHistorias();
  });

  $('#toggleSinGacetillas').addEventListener('click', () => {
    state.filtros.ocultar_gacetillas = !state.filtros.ocultar_gacetillas;
    cargarHistorias();
  });

  // Guardar vista ("Mi edición")
  $('#btnGuardarVista').addEventListener('click', () => {
    const sugerido = [
      state.filtros.categoria || '',
      state.filtros.q || '',
      state.filtros.acceso_libre ? 'Sin paywall' : '',
      state.filtros.solo_contrastadas ? 'Contrastadas' : ''
    ].filter(Boolean).join(' · ') || 'Mi edición personalizada';

    const nombre = window.prompt('Nombre para guardar esta combinación de filtros:', sugerido);
    if (!nombre || !nombre.trim()) return;
    state.presets.push({ nombre: nombre.trim().slice(0, 36), filtros: { ...state.filtros } });
    guardarJson(STORAGE_PRESETS, state.presets);
    renderPresets();
  });

  // Modales y cierre por backdrop
  $('#btnAbrirFiltros').addEventListener('click', () => {
    sincronizarControlesUI();
    $('#modalFiltros').showModal();
  });
  $('#btnCerrarFiltros').addEventListener('click', () => $('#modalFiltros').close());
  $('#btnCerrarModal').addEventListener('click', () => $('#modalHistoria').close());

  ['#modalHistoria', '#modalFiltros'].forEach(sel => {
    const dlg = $(sel);
    dlg.addEventListener('click', e => {
      if (e.target === dlg) dlg.close();
    });
  });

  $('#btnGuardarModal').addEventListener('click', () => {
    if (state.historiaActiva) toggleGuardarHistoria(state.historiaActiva);
  });

  $('#btnCopiarHistoria').addEventListener('click', async () => {
    if (!state.historiaActiva?.id) return;
    const url = `${window.location.origin}/?historia=${encodeURIComponent(state.historiaActiva.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      $('#btnCopiarHistoria').textContent = 'Enlace copiado ✓';
      setTimeout(() => { $('#btnCopiarHistoria').textContent = 'Copiar enlace'; }, 1800);
    } catch {
      window.prompt('Copiá este enlace:', url);
    }
  });

  // Formulario de filtros avanzados
  $('#formFiltros').addEventListener('submit', e => {
    e.preventDefault();
    state.filtros = {
      ...state.filtros,
      q: $('#fQuery').value.trim(),
      provincia: $('#fProvincia').value,
      categoria: $('#fCategoria').value,
      nivel: $('#fNivel').value,
      rigor: $('#fRigor').value,
      desde: $('#fDesde').value,
      hasta: $('#fHasta').value,
      medio_id: $('#fMedioIncluir').value,
      solo_contrastadas: $('#fSoloContrastadas').checked,
      acceso_libre: $('#fAccesoLibre').checked,
      ocultar_gacetillas: $('#fOcultarGacetillas').checked
    };
    state.silenciados = Array.from(document.querySelectorAll('#listaSilenciarMedios input:checked'))
      .map(inp => Number(inp.value));
    guardarJson(STORAGE_MUTED, state.silenciados);

    $('#modalFiltros').close();
    cambiarTab('Historias');
    cargarHistorias();
  });

  $('#btnLimpiarFiltros').addEventListener('click', () => {
    $('#modalFiltros').close();
    limpiarTodosFiltros();
  });

  // Atajos de teclado
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      cambiarTab('Historias');
      $('#inputBusquedaRapida').focus();
    }
  });
}

async function abrirHistoriaPorPermermalink(id) {
  if (!id || !/^\d+$/.test(String(id))) return;
  try {
    const res = await fetch(`/api/historias?historia_id=${encodeURIComponent(id)}&limit=1`);
    if (!res.ok) return;
    const data = await res.json();
    const h = (data.historias || [])[0];
    if (!h?.id) return;
    state.guardadosDetalle.set(String(h.id), h);
    abrirModalHistoria(h);
  } catch {
    // Permalink inaccesible: se mantiene la portada
  }
}

(async () => {
  const historiaParam = new URLSearchParams(window.location.search).get('historia');
  aplicarTema(localStorage.getItem(STORAGE_THEME) || 'papel');
  leerFiltrosDesdeUrl();
  actualizarContadoresGuardados();
  renderPresets();
  inicializarEventos();

  if (window.location.hash === '#transparencia') {
    cambiarTab('Transparencia');
  }

  try {
    await cargarCatalogo();
  } catch (err) {
    console.error('[Radar AR] No se pudo cargar el catálogo:', err);
  }
  await cargarHistorias();
  if (historiaParam) await abrirHistoriaPorPermermalink(historiaParam);
  if (state.guardados.length) hidratarGuardados();
})();

// ===== Navegación legal y acordeones =====
function abrirSeccionLegal(clausulaId = '') {
  cambiarTab('Transparencia');
  if (clausulaId) {
    const det = document.getElementById(clausulaId);
    if (det && det.tagName === 'DETAILS') {
      det.open = true;
      requestAnimationFrame(() => det.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }
}

function inicializarLegalUI() {
  const hashMap = {
    '#transparencia': '',
    '#terminos': 'clausula-1',
    '#privacidad': 'clausula-8',
    '#bajas': 'clausula-7'
  };

  document.querySelectorAll('[data-legal-target]').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      const target = link.dataset.legalTarget || '';
      const href = link.getAttribute('href') || '#transparencia';
      window.history.replaceState(null, '', href);
      abrirSeccionLegal(target);
    });
  });

  const btnAll = $('#btnToggleAcordeones');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      const items = Array.from(document.querySelectorAll('#vistaTransparencia details.legal-accordion'));
      const abrir = items.some(d => !d.open);
      items.forEach(d => { d.open = abrir; });
      btnAll.textContent = abrir ? 'Contraer todo' : 'Expandir todo';
    });
  }

  const sincronizarHash = () => {
    const h = window.location.hash.toLowerCase();
    if (h in hashMap) abrirSeccionLegal(hashMap[h]);
  };

  window.addEventListener('hashchange', sincronizarHash);
  sincronizarHash();
}

inicializarLegalUI();
