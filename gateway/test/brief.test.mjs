// El brief de la campaña (docs/40): las fichas de ofertas, primer paso y guion, la oferta de
// entrada, la aprobación del cliente que se cae sola y el control de cifras. Sin base.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarCambiosCampana, faltantesParaActivar, ajustesEfectivos, CAMPOS_DEL_BRIEF, CAMPOS_CAMPANA } from '../src/sdr/ajustes.mjs';
import { ofertaDelMensaje, cifrasDe, cifrasSinRespaldo } from '../src/sdr/brief.mjs';

const BIGUA = { esBigua: true };
const CLIENTE = { esBigua: false, autogestion: false };
const oferta = (nombre, mas = {}) => ({ nombre, dolor: 'Las integraciones tardan meses', solucion: 'Un equipo que las hace', ...mas });
const invalido = (fn, re) => assert.throws(fn, (e) => (re ? re.test(e.message) : true) && e.status !== 500);

test('brief: las ofertas se cargan en fichas, con su clave', () => {
  const a = aplicarCambiosCampana({}, { ofertas: [oferta('Integración de LOS'), oferta('Modernización del core', { clave: 'core', gancho: '¿Cómo vienen con el core?' })] }, BIGUA);
  assert.deepEqual(a.ofertas.map((o) => o.clave), ['integracion-de-los', 'core']);
  assert.equal(a.ofertas[1].gancho, '¿Cómo vienen con el core?');
  // Un campo vacío no se guarda.
  assert.ok(!('beneficios' in aplicarCambiosCampana({}, { ofertas: [oferta('Una', { beneficios: '' })] }, BIGUA).ofertas[0]));
  // Falta lo obligatorio, un campo que no existe, dos con la misma clave.
  invalido(() => aplicarCambiosCampana({}, { ofertas: [{ nombre: 'Sin problema' }] }, BIGUA));
  invalido(() => aplicarCambiosCampana({}, { ofertas: [oferta('Una', { precio: 'USD 10' })] }, BIGUA));
  invalido(() => aplicarCambiosCampana({}, { ofertas: [oferta('Igual'), oferta('Igual')] }, BIGUA));
  invalido(() => aplicarCambiosCampana({}, { ofertas: 'una oferta' }, BIGUA));
  // El cliente las puede cargar; la aprobación la registra Biguá.
  assert.equal(aplicarCambiosCampana({}, { ofertas: [oferta('Una')] }, CLIENTE).ofertas.length, 1);
  invalido(() => aplicarCambiosCampana({}, { brief_aprobacion: 'Yo mismo' }, CLIENTE));
  // Vaciar la lista la saca.
  assert.ok(!aplicarCambiosCampana(a, { ofertas: [] }, BIGUA).ofertas?.length);
});

test('brief: la oferta de entrada es una de las ofertas', () => {
  const dos = { ofertas: [oferta('Uno'), oferta('Dos')] };
  assert.equal(aplicarCambiosCampana({}, { ...dos, oferta_entrada: 'dos' }, BIGUA).oferta_entrada, 'dos');
  invalido(() => aplicarCambiosCampana({}, { ...dos, oferta_entrada: 'tres' }, BIGUA));
  // Si se quita la oferta que era de entrada, no queda apuntando a nada.
  const a = aplicarCambiosCampana({}, { ...dos, oferta_entrada: 'dos' }, BIGUA);
  invalido(() => aplicarCambiosCampana(a, { ofertas: [oferta('Uno')] }, BIGUA));
});

test('brief: el primer paso y el guion', () => {
  const a = aplicarCambiosCampana({}, {
    primer_paso: [{ nombre: 'Integration Health Check', que_incluye: 'Dos semanas de diagnóstico', desde: 'mail-3' }],
    guion: [{ paso: 'mail-1', intencion: 'Plantear el problema' }, { paso: 'mail-3', intencion: 'Ofrecer el primer paso' }],
    vocabulario: ['member, no customer'], datos_a_investigar: ['Qué core usa'],
  }, BIGUA);
  assert.equal(a.primer_paso[0].desde, 'mail-3');
  assert.deepEqual(a.guion.map((g) => g.paso), ['mail-1', 'mail-3']);
  invalido(() => aplicarCambiosCampana({}, { primer_paso: [{ nombre: 'Demo', que_incluye: 'x', desde: 'mail-9' }] }, BIGUA));
  invalido(() => aplicarCambiosCampana({}, { guion: [{ paso: 'mail-1', intencion: 'a' }, { paso: 'mail-1', intencion: 'b' }] }, BIGUA));
  // Los bots lo reciben; la aprobación es interna.
  const ef = ajustesEfectivos({}, { ...a, brief_aprobacion: 'Lara, 05/12, por mail' }).valores;
  for (const k of ['primer_paso', 'guion', 'vocabulario', 'datos_a_investigar']) assert.ok(ef[k], k);
  for (const k of CAMPOS_DEL_BRIEF) assert.ok(CAMPOS_CAMPANA.some((c) => c.clave === k), k);
});

test('brief: la aprobación se cae sola cuando cambia lo aprobado', () => {
  const base = aplicarCambiosCampana({}, { propuesta: 'Integraciones para credit unions', ofertas: [oferta('Uno')], brief_aprobacion: 'Lara, 05/12, por mail' }, BIGUA);
  assert.equal(base.brief_aprobacion, 'Lara, 05/12, por mail');
  // Un cambio fuera del brief no la toca.
  assert.equal(aplicarCambiosCampana(base, { tono: 'Directo' }, BIGUA).brief_aprobacion, 'Lara, 05/12, por mail');
  assert.equal(aplicarCambiosCampana(base, { datos_a_investigar: ['Qué core usa'] }, CLIENTE).brief_aprobacion, 'Lara, 05/12, por mail');
  // Guardar lo mismo, tampoco.
  assert.equal(aplicarCambiosCampana(base, { propuesta: 'Integraciones para credit unions' }, BIGUA).brief_aprobacion, 'Lara, 05/12, por mail');
  // Cambia un caso, una oferta o el vocabulario: se cae, también si lo cambia el cliente.
  for (const cambio of [{ prueba_social: 'NFTYDoor: 10x' }, { ofertas: [oferta('Uno', { gancho: 'Otro' })] }, { vocabulario: ['member'] }]) {
    assert.equal(aplicarCambiosCampana(base, cambio, CLIENTE).brief_aprobacion, undefined, JSON.stringify(cambio));
  }
  // Salvo que el mismo cambio registre la nueva.
  assert.equal(aplicarCambiosCampana(base, { prueba_social: 'NFTYDoor: 10x', brief_aprobacion: 'Lara, 09/12, en reunión' }, BIGUA).brief_aprobacion, 'Lara, 09/12, en reunión');
});

test('brief: con ofertas, para activar hace falta la de entrada y la aprobación', () => {
  const claves = (aj) => faltantesParaActivar({ tipo: 'prospeccion', ajustes: aj }, {}).map((f) => f.clave);
  assert.ok(!claves({}).includes('brief_aprobacion') && !claves({}).includes('oferta_entrada'));
  const una = claves({ ofertas: [{ clave: 'uno' }] });
  assert.ok(una.includes('brief_aprobacion') && !una.includes('oferta_entrada'));
  const dos = { ofertas: [{ clave: 'uno' }, { clave: 'dos' }] };
  assert.ok(claves(dos).includes('oferta_entrada') && claves(dos).includes('brief_aprobacion'));
  const lista = claves({ ...dos, oferta_entrada: 'uno', brief_aprobacion: 'Lara, 05/12' });
  assert.ok(!lista.includes('oferta_entrada') && !lista.includes('brief_aprobacion'));
  for (const f of faltantesParaActivar({ ajustes: dos }, {}).filter((x) => ['oferta_entrada', 'brief_aprobacion'].includes(x.clave))) assert.equal(f.bloque, 'propuesta');
});

test('brief: la oferta de un mensaje', () => {
  assert.deepEqual(ofertaDelMensaje({}, undefined), { clave: null });
  // Sin ofertas en la campaña, lo que pase el redactor no cuenta.
  assert.deepEqual(ofertaDelMensaje({}, 'algo'), { clave: null });
  assert.deepEqual(ofertaDelMensaje({ ofertas: [{ clave: 'uno' }] }, undefined), { clave: 'uno' });
  const dos = { ofertas: [{ clave: 'uno' }, { clave: 'dos' }], oferta_entrada: 'uno' };
  assert.equal(ofertaDelMensaje(dos, undefined).error, 'falta_oferta');
  assert.equal(ofertaDelMensaje(dos, 'tres').error, 'oferta_desconocida');
  assert.deepEqual(ofertaDelMensaje(dos, 'dos'), { clave: 'dos' });
});

test('brief: las cifras de un texto tienen que estar en lo citable', () => {
  assert.deepEqual(cifrasDe('Bajó 83% el tiempo, 10x cobertura y USD 600M originados en 2024, en 3 semanas'), ['83%', '10x', 'USD 600M']);
  const aj = { prueba_social: 'NFTYDoor: 10x de cobertura y USD 600M originados (caso público)', ofertas: [{ clave: 'uno', beneficios: 'Hasta 83 % menos de tiempo' }] };
  assert.deepEqual(cifrasSinRespaldo(['NFTYDoor llegó a 10X y usd 600m; ustedes podrían bajar 83%'], aj, {}), []);
  assert.deepEqual(cifrasSinRespaldo(['Crecieron 900% y bajaron 83 %'], aj, {}), ['900%']);
  // La descripción de Empresa también cuenta; un plazo o un año no son cifras de resultado.
  assert.deepEqual(cifrasSinRespaldo(['El 70% de los equipos'], {}, { descripcion: 'Trabajamos con el 70% de los equipos' }), []);
  assert.deepEqual(cifrasSinRespaldo(['Nos vemos en 2027, en 15 días, 3 personas', null], {}, {}), []);
});
