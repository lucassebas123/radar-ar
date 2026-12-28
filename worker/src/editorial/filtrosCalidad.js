import crypto from 'node:crypto';

const RUTAS_DESCARTE = /\/(espectaculos|farandula|horoscopo|astrologia|virales|curiosidades|lifestyle|tendencias|recetas|juegos|quiniela|redes-sociales)\//i;
const RUTAS_OPINION = /\/(opinion|editorial|columnistas|analisis|cartas-de-lectores)\//i;
const PATRON_PATROCINADO = /(espacio patrocinado|contenido patrocinado|publirreportaje|branded content|content lab|solicitada)/i;
const PATRON_RUMOR_CLICKBAIT = /(¡escándalo!|bombazo|no vas a creer|se filtró|estalló la interna|en los pasillos|trascendió que|horóscopo de hoy|qué signo)/i;
const PATRON_ENCUESTA = /\b(encuesta|sondeo|intención de voto|boca de urna|encuestadora)\b/i;

const ENTIDADES_HTML = {
  nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>',
  ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
  iexcl: '¡', iquest: '¿', deg: '°', ordm: 'º', ordf: 'ª'
};

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'contra', 'segun', 'tras',
  'este', 'esta', 'estos', 'estas', 'pero', 'porque', 'cuando', 'donde', 'quien',
  'fueron', 'habia', 'tiene', 'tienen', 'puede', 'pueden', 'hacer', 'hizo', 'dijo',
  'argentina', 'argentino', 'pais', 'nacional', 'gobierno', 'nuevo', 'nueva', 'anos'
]);

const MAPA_PROVINCIAS = [
  { id: '18', regex: /\b(corrientes|correntin[oa]s?|goya|paso de los libres|curuzu cuatia|ituzaingo|mercedes)\b/i },
  { id: '22', regex: /\b(chaco|chaquen[oa]s?|resistencia|saenz pena|barranqueras)\b/i },
  { id: '14', regex: /\b(cordoba|cordobes(a|es)?|villa maria|rio cuarto|carlos paz)\b/i },
  { id: '82', regex: /\b(santa fe|santafesin[oa]s?|rosario|rosarin[oa]s?|rafaela|venado tuerto)\b/i },
  { id: '50', regex: /\b(mendoza|mendocin[oa]s?|godoy cruz|san rafael|guaymallen)\b/i },
  { id: '90', regex: /\b(tucuman|tucuman[oa]s?|yerba buena|tafi viejo)\b/i },
  { id: '66', regex: /\b(salta|salten[oa]s?|oran|tartagal)\b/i },
  { id: '54', regex: /\b(misiones|misioner[oa]s?|posadas|obera|iguazu)\b/i },
  { id: '30', regex: /\b(entre rios|entrerrian[oa]s?|parana|concordia|gualeguaychu)\b/i },
  { id: '58', regex: /\b(neuquen|neuquin[oa]s?|vaca muerta|san martin de los andes)\b/i },
  { id: '62', regex: /\b(rio negro|rionegrin[oa]s?|bariloche|viedma|cipolletti|general roca)\b/i },
  { id: '26', regex: /\b(chubut|chubutense|comodoro rivadavia|trelew|puerto madryn|rawson)\b/i },
  { id: '38', regex: /\b(jujuy|jujen[oa]s?|san salvador de jujuy)\b/i },
  { id: '34', regex: /\b(formosa|formosen[oa]s?|clorinda)\b/i },
  { id: '70', regex: /\b(san juan|sanjuanin[oa]s?)\b/i },
  { id: '74', regex: /\b(san luis|puntan[oa]s?|villa mercedes)\b/i },
  { id: '86', regex: /\b(santiago del estero|santiaguen[oa]s?|la banda)\b/i },
  { id: '10', regex: /\b(catamarca|catamarquen[oa]s?)\b/i },
  { id: '46', regex: /\b(la rioja|riojan[oa]s?)\b/i },
  { id: '42', regex: /\b(la pampa|pampean[oa]s?|santa rosa)\b/i },
  { id: '78', regex: /\b(santa cruz|santacrucen[oa]s?|rio gallegos|caleta olivia)\b/i },
  { id: '94', regex: /\b(tierra del fuego|fueguin[oa]s?|ushuaia|rio grande)\b/i },
  { id: '06', regex: /\b(provincia de buenos aires|bonaerense|la plata|mar del plata|bahia blanca|conurbano|la matanza|quilmes|lanus)\b/i },
  { id: '02', regex: /\b(caba|ciudad de buenos aires|porten[oa]s?|palermo|recoleta|microcentro|obelisco)\b/i }
];

const REGLAS_CATEGORIAS = [
  { slug: 'policiales', regex: /\b(policia|detenido|allanamiento|homicidio|robo|asalto|narcotrafico|secuestro|tiroteo|accidente vial|choque|prefectura|gendarmeria)\b/i },
  { slug: 'judiciales', regex: /\b(juez|fiscal|tribunal|corte suprema|causa judicial|imputado|condena|procesamiento|fallo|amparo|indagatoria)\b/i },
  { slug: 'economia', regex: /\b(inflacion|dolar|bcra|banco central|indec|pbi|tarifas|paritarias|salario|impuestos|arca|afip|bonos|riesgo pais|mercado|exportaciones|presupuesto)\b/i },
  { slug: 'campo', regex: /\b(soja|trigo|maiz|ganaderia|retenciones|cosecha|agro|rural|sequia|senasa|frigorifico)\b/i },
  { slug: 'politica', regex: /\b(presidente|gobernador|intendente|congreso|senado|diputados|legislatura|dnu|decreto|ministerio|elecciones|gabinete|veto)\b/i },
  { slug: 'salud', regex: /\b(hospital|dengue|vacuna|obra social|prepaga|ministerio de salud|brote|epidemia|medicamentos)\b/i },
  { slug: 'educacion', regex: /\b(escuela|universidad|docentes|clases|unne|uba|becas|estudiantes|ciclo lectivo)\b/i },
  { slug: 'tecnologia', regex: /\b(inteligencia artificial|ciberseguridad|satelite|software|telecomunicaciones|internet|ciencia|conicet)\b/i },
  { slug: 'deportes', regex: /\b(futbol|afa|seleccion argentina|copa libertadores|liga profesional|tenis|basquet|turismo carretera)\b/i }
];

function decodificarEntidades(str = '') {
  return String(str)
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => ENTIDADES_HTML[name] ?? ENTIDADES_HTML[name.toLowerCase()] ?? full);
}

export function limpiarHtmlATexto(html = '') {
  const sinTags = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  // Dos pasadas suaves por si el RSS trae entidades doblemente escapadas (&amp;#124;)
  const decodificado = decodificarEntidades(decodificarEntidades(sinTags))
    .replace(/<[^>]+>/g, ' ');

  return decodificado
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizarTexto(txt = '') {
  return txt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function generarShinglesHashes(texto, n = 5) {
  const palabras = normalizarTexto(texto).split(' ').filter(Boolean);
  if (palabras.length < n) return [];
  const hashes = new Set();
  for (let i = 0; i <= palabras.length - n && hashes.size < 80; i++) {
    const gram = palabras.slice(i, i + n).join(' ');
    const h = crypto.createHash('md5').update(gram).digest('hex').slice(0, 10);
    hashes.add(h);
  }
  return [...hashes];
}

export function extraerEntidadesClave(titular, descripcion) {
  const texto = `${titular}. ${descripcion}`;
  const entidades = new Set();

  const matchesPropios = texto.match(/(?<!^|[.!?]\s)\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})?\b/g) || [];
  for (const m of matchesPropios) {
    const norm = normalizarTexto(m);
    if (norm.length >= 4 && !STOPWORDS.has(norm)) entidades.add(norm);
  }

  const siglas = texto.match(/\b[A-Z]{3,6}\b/g) || [];
  for (const s of siglas) entidades.add(s.toLowerCase());

  const tokensTitular = normalizarTexto(titular).split(' ').filter(w => w.length >= 5 && !STOPWORDS.has(w));
  for (const t of tokensTitular.slice(0, 10)) entidades.add(t);

  return [...entidades].slice(0, 20);
}

export function evaluarPiezaEditorial({ url, titular, descripcion, categoriasRss = [], fuente }) {
  const textoCompleto = `${titular} ${descripcion}`;
  const catStr = categoriasRss.join(' ');
  const catNorm = normalizarTexto(catStr);

  if (RUTAS_DESCARTE.test(url) || RUTAS_DESCARTE.test(`/${catNorm}/`)) {
    return { aceptada: false, motivo: 'seccion_excluida' };
  }

  if (PATRON_RUMOR_CLICKBAIT.test(titular) && fuente.nivel_rigor !== 'A') {
    return { aceptada: false, motivo: 'clickbait_o_rumor' };
  }

  if (titular.length < 18) {
    return { aceptada: false, motivo: 'titular_muy_corto' };
  }

  let tipo_pieza = fuente.nivel_rigor === 'A' ? 'comunicado_oficial' : 'noticia';
  const es_patrocinado = PATRON_PATROCINADO.test(textoCompleto) || PATRON_PATROCINADO.test(url);

  if (es_patrocinado) tipo_pieza = 'publirreportaje';
  else if (RUTAS_OPINION.test(url) || /\b(opinion|editorial|columna)\b/i.test(catNorm)) tipo_pieza = 'opinion';

  // Clasificar categoría unificada sobre texto normalizado (sin problemas por tildes)
  const textoCategoriaNorm = normalizarTexto(`${catStr} ${titular} ${descripcion.slice(0, 300)}`);
  let categoriaSlug = 'general';
  for (const regla of REGLAS_CATEGORIAS) {
    if (regla.regex.test(textoCategoriaNorm)) {
      categoriaSlug = regla.slug;
      break;
    }
  }

  // Geo-etiquetado de doble capa (lugar del hecho vs sede del medio)
  const normTexto = normalizarTexto(`${titular} ${descripcion.slice(0, 450)}`);
  let jurisdiccionHechoId = null;
  for (const prov of MAPA_PROVINCIAS) {
    if (prov.regex.test(normTexto)) {
      jurisdiccionHechoId = prov.id;
      break;
    }
  }
  const esNacional = !jurisdiccionHechoId && fuente.tipo_fuente !== 'diario_provincial';
  if (!jurisdiccionHechoId) {
    jurisdiccionHechoId = fuente.jurisdiccion_sede_id || '02';
  }

  return {
    aceptada: true,
    tipo_pieza,
    es_patrocinado,
    es_encuesta_electoral: PATRON_ENCUESTA.test(textoCompleto),
    categoriaSlug,
    jurisdiccionHechoId,
    esNacional,
    entidades: extraerEntidadesClave(titular, descripcion),
    shinglesHashes: generarShinglesHashes(textoCompleto, 5),
    extractoPublico: descripcion.slice(0, 240)
  };
}

export function jaccardArrays(arrA = [], arrB = []) {
  if (!arrA.length || !arrB.length) return 0;
  const setA = new Set(arrA);
  const setB = new Set(arrB);
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

// Detector de Eco Circular (colapsa réplicas textuales y mismo grupo empresarial)
export function calcularFuentesIndependientes(articulos) {
  const grupos = [];

  for (const art of articulos) {
    let esReplica = false;
    for (const g of grupos) {
      const simShingles = jaccardArrays(art.shingles_hashes, g.shinglesBase);
      const mismoGrupo = Boolean(art.grupo_empresarial && art.grupo_empresarial === g.grupoEmpresarial);
      if (simShingles > 0.45 || mismoGrupo || art.fuente_id === g.fuenteOrigenId) {
        g.miembros.push({ id: art.id, esReplica: true });
        esReplica = true;
        break;
      }
    }
    if (!esReplica) {
      grupos.push({
        fuenteOrigenId: art.fuente_id,
        grupoEmpresarial: art.grupo_empresarial,
        nivelRigor: art.nivel_rigor,
        shinglesBase: art.shingles_hashes || [],
        miembros: [{ id: art.id, esReplica: false }]
      });
    }
  }

  const independientes = grupos.length;
  const tieneNivelA = grupos.some(g => g.nivelRigor === 'A');
  const esGacetillaMasiva = articulos.length >= 3 && independientes === 1;

  let nivelVerificacion = 'fuente_unica';
  if (tieneNivelA && independientes >= 2) nivelVerificacion = 'documentado';
  else if (independientes >= 2) nivelVerificacion = 'contrastado';

  const mapaReplicas = new Map();
  for (const g of grupos) {
    for (const m of g.miembros) mapaReplicas.set(m.id, m.esReplica);
  }

  return { independientes, nivelVerificacion, esGacetillaMasiva, mapaReplicas };
}
