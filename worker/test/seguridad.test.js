import test from 'node:test';
import assert from 'node:assert/strict';
import { XMLParser } from 'fast-xml-parser';
import { esIpPrivadaOReservada } from '../src/security/ssrfGuard.js';
import { validarSalidaEditorial } from '../src/editorial/comparadorBlindado.js';
import { calcularFuentesIndependientes } from '../src/editorial/filtrosCalidad.js';

test('ssrfGuard bloquea IPv4 privadas e IPv6 mapeadas a localhost/metadata', () => {
  assert.equal(esIpPrivadaOReservada('127.0.0.1'), true);
  assert.equal(esIpPrivadaOReservada('169.254.169.254'), true);
  assert.equal(esIpPrivadaOReservada('::ffff:127.0.0.1'), true);
  assert.equal(esIpPrivadaOReservada('::ffff:169.254.169.254'), true);
  assert.equal(esIpPrivadaOReservada('::ffff:7f00:1'), true);
  assert.equal(esIpPrivadaOReservada('::1'), true);
  assert.equal(esIpPrivadaOReservada('8.8.8.8'), false);
});

test('validarSalidaEditorial rechaza cifras inventadas, violacion Campillay y nombres de menores', () => {
  const articulos = [
    { id: 1, titular: 'Detuvieron a un sospechoso por un robo de 50000 pesos en Corrientes', extracto_publico: 'La policia investiga el hecho.' },
    { id: 2, titular: 'Un hombre fue imputado tras una denuncia por robo de 50000 pesos', extracto_publico: 'Interviene la fiscalia local.' }
  ];

  assert.throws(() => validarSalidaEditorial({
    es_causa_penal_sin_condena: true,
    titulo_neutral: 'Investigan un robo en Corrientes por 50000 pesos',
    consenso_factico: [{ afirmacion: 'El acusado robó 50000 pesos en la ciudad.', fuentes_ids: [1, 2] }],
    diferencias_enfoque: [],
    datos_exclusivos_o_discrepancias: []
  }, articulos), /Campillay/);

  assert.throws(() => validarSalidaEditorial({
    es_causa_penal_sin_condena: false,
    titulo_neutral: 'Cifra inventada del 99% en Corrientes',
    consenso_factico: [{ afirmacion: 'Hubo una detencion en Corrientes por 50000 pesos.', fuentes_ids: [1, 2] }],
    diferencias_enfoque: [],
    datos_exclusivos_o_discrepancias: []
  }, articulos), /Cifra no verificada/);

  assert.throws(() => validarSalidaEditorial({
    es_causa_penal_sin_condena: true,
    titulo_neutral: 'Investigan hecho que involucra a un menor Juan Perez',
    consenso_factico: [{ afirmacion: 'Segun la policia habria ocurrido un hecho en Corrientes.', fuentes_ids: [1, 2] }],
    diferencias_enfoque: [],
    datos_exclusivos_o_discrepancias: []
  }, articulos), /26\.061/);

  const ok = validarSalidaEditorial({
    es_causa_penal_sin_condena: true,
    titulo_neutral: 'Investigan un presunto robo por 50000 pesos en Corrientes',
    consenso_factico: [{ afirmacion: 'Segun fuentes policiales, un sospechoso habria sido detenido por un hecho de 50000 pesos.', fuentes_ids: [1, 2] }],
    diferencias_enfoque: [{ fuente_id: 1, foco_titular: 'Foco en la detencion policial', tipo_fuentes_citadas: 'oficial_unica' }],
    datos_exclusivos_o_discrepancias: []
  }, articulos);
  assert.equal(ok.es_causa_penal_sin_condena, true);
});

test('calcularFuentesIndependientes colapsa replicas del mismo grupo o texto', () => {
  const res = calcularFuentesIndependientes([
    { id: 1, fuente_id: 10, grupo_empresarial: 'G1', nivel_rigor: 'B', shingles_hashes: ['a', 'b', 'c', 'd'] },
    { id: 2, fuente_id: 11, grupo_empresarial: 'G2', nivel_rigor: 'B', shingles_hashes: ['a', 'b', 'c', 'd'] },
    { id: 3, fuente_id: 12, grupo_empresarial: 'G1', nivel_rigor: 'B', shingles_hashes: ['x', 'y', 'z', 'w'] }
  ]);
  assert.equal(res.independientes, 1);
  assert.equal(res.esGacetillaMasiva, true);
});

test('fast-xml-parser v5 parsea RSS correctamente', () => {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', trimValues: true });
  const out = parser.parse('<rss><channel><item><title>Prueba</title><link>https://example.com</link></item></channel></rss>');
  assert.equal(out.rss.channel.item.title, 'Prueba');
});
