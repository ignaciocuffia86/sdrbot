// Los ajustes partidos en Empresa y campaña (docs/21 §6.2): qué vive dónde, la herencia, los
// permisos por modo (decisión 13), el volumen contra el tope (decisión 12) y lo que hace falta
// para activar una campaña. Sin base: es el módulo solo.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMPOS_EMPRESA, CAMPOS_CAMPANA, HEREDABLES, TIPOS, aplicarCambiosEmpresa, aplicarCambiosCampana,
  aplicarColumnasCampana, faltantesParaActivar, ajustesEfectivos, idiomaCorto, pieDelMail,
} from '../src/sdr/ajustes.mjs';

const BIGUA = { esBigua: true };
const OPERADO = { esBigua: false, autogestion: false };
const AUTO = { esBigua: false, autogestion: true };
const claves = (campos) => campos.map((c) => c.clave);

test('ajustes: cada campo vive en su nivel', () => {
  // Empresa es sólo quién es: cómo habla, los casos, las objeciones, las exclusiones y quién toma a
  // los interesados son de cada campaña.
  assert.deepEqual(claves(CAMPOS_EMPRESA), ['nombre_comercial', 'descripcion', 'direccion_postal', 'firma', 'acepta_mails_extrapolados',
    'crm_no_contactar']);
  assert.deepEqual(claves(CAMPOS_CAMPANA), ['propuesta', 'carnada', 'prueba_social', 'ofertas', 'oferta_entrada', 'brief_aprobacion', 'icp', 'roles_objetivo', 'excluir', 'datos_a_investigar', 'origen_cuentas', 'origen_detalle', 'apify_tope_dia', 'enriquecimiento', 'llamado_accion', 'primer_paso', 'guion', 'idioma', 'tono', 'ejemplos_mensajes', 'vocabulario', 'links_permitidos', 'can_spam', 'positivos', 'objeciones',
    'responsable_positivos', 'responsable_email', 'derivacion', 'link_agenda', 'acepta_mails_extrapolados', 'acepta_mails_del_cliente',
    'canales', 'mails_secuencia', 'dias_entre_mails', 'dias_sin_aceptar', 'dias_sin_responder']);
  for (const k of ['tono', 'idioma', 'prueba_social', 'excluir', 'objeciones', 'responsable_positivos', 'responsable_email', 'derivacion', 'link_agenda']) {
    assert.ok(!claves(CAMPOS_EMPRESA).includes(k) && claves(CAMPOS_CAMPANA).includes(k), k);
  }
  // La señal por avisos se fue con el diseño de antes (docs/35).
  for (const k of ['senal_avisos', 'dias_aviso']) assert.ok(!claves(CAMPOS_CAMPANA).includes(k) && !claves(CAMPOS_EMPRESA).includes(k), k);
  // Los tipos y los orígenes de cuentas que hay.
  assert.deepEqual(Object.keys(TIPOS), ['prospeccion', 'lista']);
  assert.deepEqual(CAMPOS_CAMPANA.find((c) => c.clave === 'origen_cuentas').opciones, ['apify', 'hubspot']);
  assert.deepEqual(HEREDABLES, ['acepta_mails_extrapolados']);
  // La firma es del buzón y de Empresa, nunca de la campaña (decisión 11); el texto libre de
  // buzones y la oferta no siguen.
  for (const k of ['firma', 'buzones', 'oferta', 'cuentas_por_dia']) assert.ok(!claves(CAMPOS_CAMPANA).includes(k), k);
  for (const k of ['oferta', 'buzones', 'icp', 'cuentas_por_dia']) assert.ok(!claves(CAMPOS_EMPRESA).includes(k), k);
  // Lo que se hereda está en los dos niveles.
  for (const k of HEREDABLES) {
    assert.ok(claves(CAMPOS_EMPRESA).includes(k) && claves(CAMPOS_CAMPANA).includes(k), k);
    assert.equal(CAMPOS_CAMPANA.find((c) => c.clave === k).hereda, true);
  }
});

test('ajustes: Empresa valida su formulario y no acepta campos de campaña', () => {
  const e = aplicarCambiosEmpresa({}, { nombre_comercial: ' Acme ', descripcion: 'QA', firma: 'Equipo Acme' }, OPERADO);
  assert.deepEqual(e, { nombre_comercial: 'Acme', descripcion: 'QA', firma: 'Equipo Acme' });
  assert.throws(() => aplicarCambiosEmpresa(e, { icp: 'x' }, BIGUA), /No existe el campo «icp»/);
  for (const k of ['tono', 'idioma', 'excluir', 'prueba_social', 'objeciones', 'responsable_email']) {
    assert.throws(() => aplicarCambiosEmpresa(e, { [k]: 'x' }, BIGUA), new RegExp(`No existe el campo «${k}»`));
  }
  assert.throws(() => aplicarCambiosEmpresa(e, { acepta_mails_extrapolados: true }, OPERADO), /lo cambia Biguá/);
  assert.equal(aplicarCambiosEmpresa(e, { acepta_mails_extrapolados: true }, AUTO).acepta_mails_extrapolados, true);
  assert.equal(aplicarCambiosEmpresa(e, { descripcion: '' }, OPERADO).descripcion, undefined);
  // Con qué arma guardian_crm «No contactar» lo acuerda Biguá.
  assert.throws(() => aplicarCambiosEmpresa(e, { crm_no_contactar: 'Clientes: lifecyclestage = customer' }, AUTO), /lo cambia Biguá/);
  assert.equal(aplicarCambiosEmpresa(e, { crm_no_contactar: 'Clientes: lifecyclestage = customer' }, BIGUA).crm_no_contactar, 'Clientes: lifecyclestage = customer');
});

test('ajustes: campaña, links permitidos y sus propios casos', () => {
  const c = aplicarCambiosCampana({}, {
    propuesta: 'Webinar de automatización', links_permitidos: 'https://acme.test/webinar\nhttps://acme.test/webinar',
    prueba_social: 'Retail: 40 % menos de regresión\n\nBanca: 5 días a 6 horas (caso publicado)',
  }, OPERADO);
  assert.deepEqual(c.links_permitidos, ['https://acme.test/webinar']);
  assert.deepEqual(c.prueba_social, ['Retail: 40 % menos de regresión', 'Banca: 5 días a 6 horas (caso publicado)']);
  assert.throws(() => aplicarCambiosCampana(c, { links_permitidos: 'http://acme.test' }, OPERADO), /https:\/\//);
  assert.throws(() => aplicarCambiosCampana(c, { links_permitidos: ['https://a.test', 'https://b.test', 'https://c.test', 'https://d.test'] },
    OPERADO), /máximo es 3/);
  assert.throws(() => aplicarCambiosCampana(c, { firma: 'x' }, BIGUA), /No existe el campo «firma»/);
});

test('ajustes: permisos de la campaña según el modo (decisión 13)', () => {
  // En los dos modos, el contenido.
  for (const p of [OPERADO, AUTO]) {
    const c = aplicarCambiosCampana({}, { icp: 'Software', llamado_accion: 'Una charla', tono: 'cercano' }, p);
    assert.equal(c.icp, 'Software');
  }
  // En autogestionado, además, el ritmo.
  assert.throws(() => aplicarCambiosCampana({}, { acepta_mails_del_cliente: false }, OPERADO), /lo cambia Biguá/);
  assert.equal(aplicarCambiosCampana({}, { acepta_mails_del_cliente: false }, AUTO).acepta_mails_del_cliente, false);
  // Siempre Biguá: las fuentes. Los canales y la secuencia, como el volumen: en autogestión, el cliente (docs/39).
  assert.equal(aplicarCambiosCampana({}, { canales: 'correo', mails_secuencia: 2 }, AUTO).canales, 'correo');
  assert.throws(() => aplicarCambiosCampana({}, { canales: 'correo' }, OPERADO), /lo cambia Biguá/);
  assert.throws(() => aplicarCambiosCampana({}, { canales: 'whatsapp' }, BIGUA), /es uno de/);
  assert.throws(() => aplicarCambiosCampana({}, { mails_secuencia: 4 }, BIGUA));
  assert.throws(() => aplicarCambiosCampana({}, { origen_detalle: 'actor: x' }, AUTO), /lo cambia Biguá/);
  assert.equal(aplicarCambiosCampana({}, { origen_detalle: 'actor: x' }, BIGUA).origen_detalle, 'actor: x');
  assert.throws(() => aplicarCambiosCampana({}, { origen_cuentas: 'apify' }, AUTO), /lo cambia Biguá/);
  // El origen es Apify o HubSpot, nada más.
  assert.throws(() => aplicarCambiosCampana({}, { origen_cuentas: 'avisos_asci' }, BIGUA), /es uno de: apify, hubspot/);
  assert.equal(aplicarCambiosCampana({}, { origen_cuentas: 'hubspot' }, BIGUA).origen_cuentas, 'hubspot');
  // Mandar sin cambios lo que no puede tocar no es un error (el panel manda el formulario entero).
  assert.deepEqual(aplicarCambiosCampana({ origen_detalle: 'actor: x' }, { origen_detalle: 'actor: x' }, OPERADO), { origen_detalle: 'actor: x' });

  const fila = { nombre: 'Principal', tipo: 'prospeccion', estado: 'activa', cuentas_por_dia: 5, calibracion_mails: 20 };
  assert.deepEqual(aplicarColumnasCampana(fila, { nombre: 'Principal AR' }, OPERADO), { nombre: 'Principal AR' });
  assert.throws(() => aplicarColumnasCampana(fila, { estado: 'pausada' }, OPERADO), /lo cambia Biguá/);
  assert.deepEqual(aplicarColumnasCampana(fila, { estado: 'pausada' }, AUTO), { estado: 'pausada' });
  assert.throws(() => aplicarColumnasCampana(fila, { calibracion_mails: 0 }, AUTO), /lo cambia Biguá/);
  assert.throws(() => aplicarColumnasCampana(fila, { dripify_campana_id: 9 }, AUTO), /lo cambia Biguá/);
  assert.deepEqual(aplicarColumnasCampana(fila, { calibracion_mails: 0, dripify_campana_id: 9 }, BIGUA), { calibracion_mails: 0, dripify_campana_id: 9 });
});

test('ajustes: estados de la campaña', () => {
  assert.throws(() => aplicarColumnasCampana(null, { tipo: 'lista' }, BIGUA), /necesita un nombre/);
  assert.deepEqual(aplicarColumnasCampana(null, { nombre: 'Webinar', tipo: 'lista' }, BIGUA), { nombre: 'Webinar', tipo: 'lista' });
  // Los tipos de antes ya no existen.
  for (const t of ['evento', 'reactivacion']) {
    assert.throws(() => aplicarColumnasCampana(null, { nombre: 'Webinar', tipo: t }, BIGUA), /«Tipo» es uno de: prospeccion, lista/);
  }
  assert.throws(() => aplicarColumnasCampana(null, { nombre: 'X', estado: 'activa' }, BIGUA), /arranca en borrador/);

  const activa = { nombre: 'X', tipo: 'lista', estado: 'activa', cuentas_por_dia: 3 };
  assert.throws(() => aplicarColumnasCampana(activa, { tipo: 'prospeccion' }, BIGUA), /no cambia una vez activada/);
  assert.throws(() => aplicarColumnasCampana(activa, { estado: 'borrador' }, BIGUA), /no vuelve a borrador/);
  assert.deepEqual(aplicarColumnasCampana(activa, { estado: 'terminada' }, BIGUA), { estado: 'terminada' });

  const terminada = { ...activa, estado: 'terminada' };
  assert.throws(() => aplicarColumnasCampana(terminada, { estado: 'activa' }, BIGUA), /no se reactiva/);
  assert.throws(() => aplicarColumnasCampana(terminada, { nombre: 'Y' }, BIGUA), /no se edita/);

  // Fechas: el formato, el orden, y la que llega de la base como Date.
  assert.throws(() => aplicarColumnasCampana(activa, { inicio: '2026-02-30' }, BIGUA), /AAAA-MM-DD/);
  assert.throws(() => aplicarColumnasCampana(activa, { inicio: '2026-11-20', fin: '2026-11-10' }, BIGUA), /después del inicio/);
  const conFechas = { ...activa, inicio: new Date(2026, 10, 10), fin: new Date(2026, 10, 28) };
  assert.deepEqual(aplicarColumnasCampana(conFechas, { inicio: '2026-11-10', fin: '2026-11-28' }, BIGUA), {});
  assert.throws(() => aplicarColumnasCampana(conFechas, { fin: '2026-11-01' }, BIGUA), /después del inicio/);
});

test('ajustes: el volumen de las activas no pasa el tope del cliente (decisión 12)', () => {
  const borrador = { nombre: 'B', tipo: 'prospeccion', estado: 'borrador', cuentas_por_dia: 8 };
  // Sola, sin tope: se activa.
  assert.deepEqual(aplicarColumnasCampana(borrador, { estado: 'activa' }, BIGUA), { estado: 'activa' });
  // Con otra activa, sin tope cargado: no.
  assert.throws(() => aplicarColumnasCampana(borrador, { estado: 'activa' }, BIGUA, { otrasActivas: 5 }), /tope de cuentas por día/);
  // Con tope: hasta el tope.
  assert.deepEqual(aplicarColumnasCampana(borrador, { estado: 'activa' }, BIGUA, { tope: 13, otrasActivas: 5 }), { estado: 'activa' });
  assert.throws(() => aplicarColumnasCampana(borrador, { estado: 'activa' }, BIGUA, { tope: 12, otrasActivas: 5 }), /sumarían 13/);
  const activa = { ...borrador, estado: 'activa' };
  assert.throws(() => aplicarColumnasCampana(activa, { cuentas_por_dia: 9 }, AUTO, { tope: 13, otrasActivas: 5 }), /sumarían 14/);
  // Vaciar el volumen no deja la campaña sin valor (la columna no admite vacío).
  assert.throws(() => aplicarColumnasCampana(activa, { cuentas_por_dia: '' }, BIGUA), /no puede quedar vacío/);
  // Un borrador puede tener cualquier volumen: se controla al activarlo.
  assert.deepEqual(aplicarColumnasCampana(borrador, { cuentas_por_dia: 50 }, AUTO, { tope: 13, otrasActivas: 5 }), { cuentas_por_dia: 50 });
});

test('ajustes: lo que falta para activar una campaña', () => {
  const empresa = { nombre_comercial: 'Acme' };
  const vacia = { tipo: 'prospeccion', ajustes: {}, buzones: [], cuentas_por_dia: 0 };
  assert.deepEqual(faltantesParaActivar(vacia, empresa).map((f) => f.clave), ['propuesta', 'roles_objetivo', 'icp', 'origen_cuentas',
    'origen_detalle', 'canales', 'cuentas_por_dia', 'responsable_positivos', 'responsable_email', 'idioma']);

  const lista = { tipo: 'prospeccion', ajustes: { propuesta: 'QA', icp: 'Software', roles_objetivo: ['CTO'],
    origen_cuentas: 'apify', origen_detalle: 'actor: avisos; búsqueda: qa',
    responsable_positivos: 'Ana Pérez', responsable_email: 'ana@acme.test', idioma: 'español', canales: 'correo' },
    buzones: ['00000000-0000-0000-0000-000000000001'], cuentas_por_dia: 5 };
  assert.deepEqual(faltantesParaActivar(lista, empresa), []);
  // Quién toma a los interesados es de la campaña: el de Empresa ya no cuenta.
  const sinResponsable = { ...lista, ajustes: { propuesta: 'QA', icp: 'Software', roles_objetivo: ['CTO'], idioma: 'inglés', canales: 'correo',
    origen_cuentas: 'apify', origen_detalle: 'actor: avisos' } };
  assert.deepEqual(faltantesParaActivar(sinResponsable, { ...empresa, responsable_positivos: 'Ana', responsable_email: 'ana@acme.test' })
    .map((f) => f.clave), ['responsable_positivos', 'responsable_email']);
  assert.deepEqual(faltantesParaActivar(lista, {}).map((f) => f.clave), ['nombre_comercial']);

  // Fuentes: una prospección necesita de dónde salen sus cuentas y cómo se arman allá (docs/29).
  const sinFuente = { ...lista, ajustes: { ...lista.ajustes, origen_cuentas: undefined, origen_detalle: undefined } };
  assert.deepEqual(faltantesParaActivar(sinFuente, empresa).map((f) => f.clave), ['origen_cuentas', 'origen_detalle']);
  const hubspot = { ...lista, ajustes: { ...lista.ajustes, origen_cuentas: 'hubspot', origen_detalle: undefined } };
  assert.deepEqual(faltantesParaActivar(hubspot, empresa).map((f) => f.clave), ['origen_detalle']);
  assert.deepEqual(faltantesParaActivar({ ...hubspot, ajustes: { ...hubspot.ajustes, origen_detalle: 'Empresas con sdr_segmento = lending' } }, empresa), []);
  // Cada paso de la cadena lo hace un bot: sin quien trae las cuentas de su origen, o sin quien envía, no se activa.
  const conHubspot = { ...hubspot, ajustes: { ...hubspot.ajustes, origen_detalle: 'Empresas con sdr_segmento = lending' } };
  assert.deepEqual(faltantesParaActivar(conHubspot, empresa, ['orquestador', 'senales', 'redactor', 'correo']).map((f) => f.clave), ['bots_activos']);
  assert.match(faltantesParaActivar(conHubspot, empresa, ['orquestador', 'senales', 'redactor', 'correo'])[0].mensaje, /guardian_crm, que trae las cuentas/);
  assert.deepEqual(faltantesParaActivar(conHubspot, empresa, ['orquestador', 'senales', 'guardian_crm', 'redactor', 'correo']), []);
  assert.match(faltantesParaActivar(lista, empresa, ['orquestador', 'senales', 'redactor'])[0].mensaje, /correo, que manda los mails/);
  const conLinkedin = (canales) => ({ ...lista, ajustes: { ...lista.ajustes, canales } });
  assert.match(faltantesParaActivar(conLinkedin('juntos'), empresa, ['orquestador', 'senales', 'redactor', 'correo'])[0].mensaje, /linkedin, que carga los textos/);
  assert.deepEqual(faltantesParaActivar(conLinkedin('linkedin'), empresa, ['orquestador', 'senales', 'redactor', 'linkedin']), [], 'sólo LinkedIn no pide el bot de correo');
  // Una «Lista del cliente» no busca cuentas: no pide audiencia ni fuente, pero sí los cargos y su lista cargada.
  const deLista = { ...lista, tipo: 'lista', ajustes: { propuesta: 'QA', responsable_positivos: 'Ana', responsable_email: 'ana@acme.test', idioma: 'español', canales: 'correo' } };
  assert.deepEqual(faltantesParaActivar(deLista, empresa).map((f) => f.clave), ['roles_objetivo']);
  assert.deepEqual(faltantesParaActivar({ ...deLista, cuentas_de_lista: 0, ajustes: { ...deLista.ajustes, roles_objetivo: ['CTO'] } }, empresa).map((f) => f.clave), ['lista']);
  assert.deepEqual(faltantesParaActivar({ ...deLista, cuentas_de_lista: 3, ajustes: { ...deLista.ajustes, roles_objetivo: ['CTO'] } }, empresa), []);
  // Los canales (docs/39 §2): sin elegirlos no se activa; con correo hace falta un buzón, salvo con
  // LinkedIn primero (quien pasa a correo espera, docs/32 §6.4); sólo LinkedIn no pide buzones.
  const sin = (canales) => faltantesParaActivar({ ...conLinkedin(canales), buzones: [] }, empresa).map((f) => f.clave);
  assert.deepEqual(sin(undefined), ['canales']);
  assert.deepEqual(sin('correo'), ['buzones']);
  assert.deepEqual(sin('juntos'), ['buzones']);
  assert.deepEqual(sin('linkedin'), []);
  assert.deepEqual(sin('linkedin_luego_correo'), []);
});

test('ajustes: lo que leen los bots, quién es la empresa y lo de la campaña', () => {
  // Lo que no es de Empresa, aunque estuviera guardado ahí, no llega a los bots: sólo cuenta lo de la
  // campaña.
  const empresa = {
    nombre_comercial: 'Acme', descripcion: 'QA', firma: 'Equipo Acme', tono: 'formal', idioma: 'español',
    excluir: ['consultoras'], objeciones: ['Caro: vale la pena'], prueba_social: ['Caso A', 'Caso B'],
    responsable_email: 'ana@acme.test', link_agenda: 'https://acme.test/agenda', acepta_mails_extrapolados: false,
  };
  const campana = {
    propuesta: 'Webinar', tono: 'cercano', idioma: 'inglés', excluir: ['estudios'], prueba_social: ['Caso C'],
    responsable_positivos: 'John Doe', responsable_email: 'john@acme.test',
    acepta_mails_extrapolados: true, links_permitidos: ['https://acme.test/webinar'],
  };
  const { valores, origen } = ajustesEfectivos(empresa, campana, 'lista');
  assert.equal(valores.tono, 'cercano');
  assert.equal(origen.tono, 'campana');
  assert.equal(valores.idioma, 'inglés');
  assert.equal(valores.acepta_mails_extrapolados, true);
  assert.deepEqual(valores.excluir, ['estudios']);
  assert.equal(origen.excluir, 'campana');
  assert.equal(valores.objeciones, undefined);
  assert.deepEqual(valores.prueba_social, ['Caso C']);
  assert.equal(valores.responsable_email, 'john@acme.test');
  assert.equal(valores.link_agenda, undefined);
  assert.equal(valores.firma, 'Equipo Acme');
  assert.equal(valores.llamado_accion, TIPOS.lista.llamado_accion);
  assert.equal(origen.llamado_accion, 'tipo');
  assert.equal(Object.keys(valores)[0], 'nombre_comercial');

  // Sin nada propio, la campaña no toma el tono ni los casos de Empresa; los mails deducidos, sí.
  const sola = ajustesEfectivos(empresa, {}).valores;
  for (const k of ['tono', 'idioma', 'prueba_social', 'objeciones', 'excluir', 'responsable_email']) assert.equal(sola[k], undefined, k);
  assert.equal(sola.acepta_mails_extrapolados, false);
});

test('ajustes: CAN-SPAM, el pie del mail en el idioma de la campaña', () => {
  for (const [t, e] of [['Inglés', 'en'], ['English (US)', 'en'], ['en-US', 'en'], ['Español, de vos en Argentina', 'es'],
    ['español; inglés si contestan en inglés', 'es'], [undefined, 'es']]) assert.equal(idiomaCorto(t), e, t);
  assert.equal(pieDelMail({ idioma: 'Inglés', direccion_postal: '1 Main St' }), null, 'sin CAN-SPAM, sin pie');
  assert.equal(pieDelMail({ can_spam: true }), null, 'sin dirección no hay pie (la campaña no se activa)');
  const en = pieDelMail({ can_spam: true, idioma: 'English', nombre_comercial: 'Lo que escribió el cliente', direccion_postal: 'Crombie LLC\n1 Main St\nMiami, FL 33131' });
  assert.deepEqual([en.idioma, en.asuntoBaja], ['en', 'unsubscribe']);
  assert.match(en.texto, /^Crombie LLC, 1 Main St, Miami, FL 33131\nIf you would rather not hear from us, just reply "unsubscribe"/);
  assert.doesNotMatch(en.texto, /cliente/, 'el pie lleva sólo lo que carga Biguá: sale sin la aprobación de cada mail');
  // La dirección la carga Biguá, y sin links (el pie no pasa por el control de links).
  assert.throws(() => aplicarCambiosEmpresa({}, { direccion_postal: '1 Main St' }, AUTO), /lo cambia Biguá/);
  assert.throws(() => aplicarCambiosEmpresa({}, { direccion_postal: '1 Main St https://x.test' }, BIGUA), /no lleva links/);
  assert.equal(aplicarCambiosEmpresa({}, { direccion_postal: 'Crombie LLC, 1 Main St' }, BIGUA).direccion_postal, 'Crombie LLC, 1 Main St');
  assert.match(pieDelMail({ can_spam: true, idioma: 'español', direccion_postal: 'Calle 1' }).texto, /responda «baja»/);

  // Activar una campaña con CAN-SPAM pide la dirección postal de Empresa.
  const k = { tipo: 'lista', buzones: ['00000000-0000-0000-0000-000000000001'], cuentas_por_dia: 5,
    ajustes: { propuesta: 'X', roles_objetivo: ['CTO'], idioma: 'English', responsable_positivos: 'Ana', responsable_email: 'ana@x.test', can_spam: true, canales: 'correo' } };
  assert.deepEqual(faltantesParaActivar(k, { nombre_comercial: 'Acme' }).map((f) => [f.bloque, f.clave]), [['empresa', 'direccion_postal']]);
  assert.deepEqual(faltantesParaActivar(k, { nombre_comercial: 'Acme', direccion_postal: '1 Main St' }), []);
  assert.throws(() => aplicarCambiosCampana({}, { can_spam: true }, OPERADO), /lo cambia Biguá/);
});
