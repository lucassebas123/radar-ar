if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const state = {
  tab: 'Historias',
  filtros: {
    q: '', provincia: '', categoria: '', desde: '', hasta: '',
    solo_contrastadas: false, ocultar_gacetillas: true
  },
  catalogo: { fuentes: [], jurisdicciones: [], categorias: [] },
  historias: []
};

const $ = sel => document.querySelector(sel);

function escapeHtml(str = '') {
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

function formatoFecha(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function abrirNotaOriginal(nota, contexto) {
  // 1. Notificación silenciosa a tu indicador privado (sin bloquear al usuario)
  const payload = JSON.stringify({
    contenido_id: nota.id,
    historia_id: contexto.historiaId || null,
    origen_pantalla: contexto.pantalla,
    posicion_en_lista: contexto.posicion
  });
  if (navigator.sendBeacon) {
    navigator.sendBeacon('/api/outbound', new Blob([payload], { type: 'application/json' }));
  }

  // 2. Apertura directa al dominio del diario (con UTM auditable si el medio lo soporta)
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
    documentado: 'Documentado (Oficial + Prensa)',
    contrastado: 'Contrastado',
    fuente_unica: 'Fuente única'
  };
  return `<span class="badge badge-${escapeHtml(nivel)}">${textos[nivel] || nivel}</span>`;
}

function renderChips() {
  const cont = $('#chipsActivos');
  const chips = [];
  const f = state.filtros;
  if (f.q) chips.push(`"${f.q}"`);
  if (f.provincia) {
    const p = state.catalogo.jurisdicciones.find(j => j.id === f.provincia);
    chips.push(p ? p.nombre : f.provincia);
  }
  if (f.categoria) {
    const c = state.catalogo.categorias.find(x => x.slug === f.categoria);
    chips.push(c ? c.nombre : f.categoria);
  }
  if (f.desde || f.hasta) chips.push(`${f.desde || '...'} a ${f.hasta || 'hoy'}`);
  if (f.solo_contrastadas) chips.push('Solo 2+ fuentes');
  cont.innerHTML = chips.map(t => `<span class="chip">${escapeHtml(t)}</span>`).join('');
}

async function cargarCatalogo() {
  const res = await fetch('/api/kiosco');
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
  renderFederal();
  renderKiosco();
}

async function cargarHistorias() {
  const cont = $('#vistaHistorias');
  cont.innerHTML = '<div class="card">Cargando historias verificadas...</div>';
  renderChips();

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(state.filtros)) {
    if (v !== '' && v !== false) params.set(k, String(v));
  }

  const res = await fetch(`/api/historias?${params.toString()}`);
  const data = await res.json();
  state.historias = data.historias || [];

  $('#alertaVeda').classList.toggle('hidden', !data.modo_veda);

  if (!state.historias.length) {
    cont.innerHTML = '<div class="card">No se encontraron historias con los filtros actuales. Ejecutá la ingesta o limpiá los filtros.</div>';
    return;
  }

  cont.innerHTML = state.historias.map((h, idx) => `
    <article class="card clickable" data-historia-idx="${idx}">
      <div class="meta-row">
        ${badgeVerificacion(h.nivel_verificacion)}
        <span>${escapeHtml(h.jurisdicciones?.nombre || 'Argentina')}</span>
        <span>•</span>
        <span>${escapeHtml(h.categorias?.nombre || 'General')}</span>
        ${h.es_gacetilla_masiva ? '<span class="badge badge-alerta">Posible gacetilla repetida</span>' : ''}
      </div>
      <h3>${escapeHtml(h.titulo_neutral)}</h3>
      <div class="card-foot">
        <span>${h.fuentes_independientes_n} fuente(s) independiente(s) • ${h.cantidad_medios} publicación(es)</span>
        <span>${formatoFecha(h.ultima_actualizacion)}</span>
      </div>
    </article>
  `).join('');

  cont.querySelectorAll('[data-historia-idx]').forEach(el => {
    el.addEventListener('click', () => abrirModalHistoria(state.historias[Number(el.dataset.historiaIdx)]));
  });
}

function abrirModalHistoria(h) {
  $('#modalTitulo').textContent = h.titulo_neutral;
  const analisis = Array.isArray(h.analisis_comparativos)
    ? h.analisis_comparativos[0]
    : h.analisis_comparativos;

  let html = `<div class="meta-row">
    ${badgeVerificacion(h.nivel_verificacion)}
    <span>${escapeHtml(h.jurisdicciones?.nombre || 'Argentina')}</span>
    <span>•</span>
    <span>${escapeHtml(h.categorias?.nombre || 'General')}</span>
  </div>`;

  if (h.es_gacetilla_masiva) {
    html += `<p class="badge badge-alerta">Advertencia: varios medios publicaron texto muy similar o del mismo origen. No se genera consenso fáctico.</p>`;
  }

  if (analisis && analisis.consenso_factico?.length && h.fuentes_independientes_n >= 2) {
    html += `<section class="bloque-consenso">
      <h4>Consenso fáctico (respaldado por 2+ fuentes independientes)</h4>
      <ul>${analisis.consenso_factico.map(c => `<li>${escapeHtml(c.afirmacion)}</li>`).join('')}</ul>
    </section>`;

    if (analisis.datos_exclusivos_o_discrepancias?.length) {
      html += `<section class="bloque-consenso">
        <h4>Discrepancias o datos exclusivos</h4>
        <ul>${analisis.datos_exclusivos_o_discrepancias.map(d => `<li>${escapeHtml(d.descripcion)}</li>`).join('')}</ul>
      </section>`;
    }
  }

  const notas = (h.historia_contenidos || []).map(hc => ({ ...hc.contenidos, es_replica: hc.es_replica }));
  html += `<h4 class="seccion-sub">Comparador de titulares originales (${notas.length})</h4>`;
  html += notas.map((n, pos) => `
    <div class="medio-item">
      <div class="meta-row">
        <strong>${escapeHtml(n.fuentes?.nombre || 'Medio')}</strong>
        <span class="badge badge-fuente_unica">Nivel ${escapeHtml(n.fuentes?.nivel_rigor || 'B')}</span>
        ${n.fuentes?.requiere_suscripcion ? '<span class="badge badge-alerta">Suscripción</span>' : ''}
        ${n.es_replica ? '<span class="badge badge-alerta">Texto similar / Réplica</span>' : ''}
        <span>${formatoFecha(n.publicado_en)}</span>
      </div>
      <h5>${escapeHtml(n.titular)}</h5>
      <p>${escapeHtml(n.extracto_publico || '')}</p>
      <button type="button" class="btn-outline" data-open-nota="${pos}">Leer nota original →</button>
    </div>
  `).join('');

  $('#modalContenido').innerHTML = html;
  $('#modalContenido').querySelectorAll('[data-open-nota]').forEach(btn => {
    const pos = Number(btn.dataset.openNota);
    btn.addEventListener('click', () => abrirNotaOriginal(notas[pos], {
      historiaId: h.id, pantalla: 'comparador', posicion: pos + 1
    }));
  });

  $('#modalHistoria').showModal();
}

function renderFederal() {
  const cont = $('#vistaFederal');
  cont.innerHTML = `
    <div class="card">
      <h3>Explorador Federal (24 Jurisdicciones INDEC)</h3>
      <p class="subtitle">Tocá una provincia para filtrar las historias ocurridas en esa jurisdicción.</p>
    </div>
    <div class="prov-grid">
      ${state.catalogo.jurisdicciones.map(j => `
        <button type="button" class="prov-btn" data-prov="${escapeHtml(j.id)}">
          <span class="prov-region">${escapeHtml(j.region)}</span>
          <strong>${escapeHtml(j.nombre)}</strong>
        </button>
      `).join('')}
    </div>
  `;
  cont.querySelectorAll('[data-prov]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filtros.provincia = btn.dataset.prov;
      $('#fProvincia').value = btn.dataset.prov;
      cambiarTab('Historias');
      cargarHistorias();
    });
  });
}

function renderKiosco() {
  const cont = $('#vistaKiosco');
  cont.innerHTML = `
    <div class="card">
      <h3>Modo Kiosco (Lista Blanca Curada)</h3>
      <select id="selMedioKiosco" style="width:100%;margin-top:8px;padding:10px;background:#0b1120;color:#e2e8f0;border:1px solid #273554;border-radius:8px;">
        <option value="">Elegí un diario, revista u organismo oficial...</option>
        ${state.catalogo.fuentes.map(f => `<option value="${f.id}">${escapeHtml(f.nombre)} [Nivel ${escapeHtml(f.nivel_rigor)}]</option>`).join('')}
      </select>
    </div>
    <div id="listaKiosco"></div>
  `;
  $('#selMedioKiosco').addEventListener('change', async e => {
    const id = e.target.value;
    const target = $('#listaKiosco');
    if (!id) { target.innerHTML = ''; return; }
    target.innerHTML = '<div class="card">Cargando publicaciones del medio...</div>';
    const res = await fetch(`/api/kiosco?fuente_id=${encodeURIComponent(id)}`);
    const data = await res.json();
    const notas = data.notas || [];
    if (!notas.length) {
      target.innerHTML = '<div class="card">Sin publicaciones recientes indexadas para este medio.</div>';
      return;
    }
    target.innerHTML = notas.map((n, pos) => `
      <article class="card" style="margin-bottom:10px;">
        <div class="meta-row">
          <span>${escapeHtml(n.categorias?.nombre || 'General')}</span>
          <span>•</span>
          <span>${escapeHtml(n.jurisdicciones?.nombre || 'Argentina')}</span>
          <span>•</span>
          <span>${formatoFecha(n.publicado_en)}</span>
        </div>
        <h3>${escapeHtml(n.titular)}</h3>
        <p style="color:#94a3b8;font-size:0.86rem;">${escapeHtml(n.extracto_publico || '')}</p>
        <button type="button" class="btn-outline" data-kiosco-pos="${pos}">Leer nota original →</button>
      </article>
    `).join('');
    target.querySelectorAll('[data-kiosco-pos]').forEach(btn => {
      const pos = Number(btn.dataset.kioscoPos);
      btn.addEventListener('click', () => abrirNotaOriginal(notas[pos], {
        historiaId: null, pantalla: 'kiosco', posicion: pos + 1
      }));
    });
  });
}

function cambiarTab(nombre) {
  state.tab = nombre;
  ['Historias', 'Federal', 'Kiosco', 'Transparencia'].forEach(t => {
    $(`#vista${t}`).classList.toggle('hidden', t !== nombre);
  });
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === nombre);
  });
}

// Eventos UI
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => cambiarTab(btn.dataset.tab));
});
$('#btnAbrirFiltros').addEventListener('click', () => $('#modalFiltros').showModal());
$('#btnCerrarFiltros').addEventListener('click', () => $('#modalFiltros').close());
$('#btnCerrarModal').addEventListener('click', () => $('#modalHistoria').close());

$('#formFiltros').addEventListener('submit', e => {
  e.preventDefault();
  state.filtros = {
    q: $('#fQuery').value.trim(),
    provincia: $('#fProvincia').value,
    categoria: $('#fCategoria').value,
    desde: $('#fDesde').value,
    hasta: $('#fHasta').value,
    solo_contrastadas: $('#fSoloContrastadas').checked,
    ocultar_gacetillas: $('#fOcultarGacetillas').checked
  };
  $('#modalFiltros').close();
  cambiarTab('Historias');
  cargarHistorias();
});

$('#btnLimpiarFiltros').addEventListener('click', () => {
  $('#formFiltros').reset();
  $('#fOcultarGacetillas').checked = true;
  state.filtros = { q: '', provincia: '', categoria: '', desde: '', hasta: '', solo_contrastadas: false, ocultar_gacetillas: true };
  $('#modalFiltros').close();
  cargarHistorias();
});

(async () => {
  await cargarCatalogo();
  await cargarHistorias();
})();
