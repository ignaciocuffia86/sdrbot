// El catálogo de bots del SDR (docs/35 §4): un equipo por canal. Cada cliente activa los suyos
// (sdr.cliente_config.bots_activos) y el gateway sabe qué hace cada bot por sus papeles, no por su
// nombre: de qué origen trae cuentas, de qué etapa toma trabajo, por qué canal envía y qué canal
// atiende. Con eso no deja activar una campaña si falta un bot de su cadena, y el reloj y los
// despertadores saben a quién le toca cada cosa en cada cliente.

// etapa: en qué parte de la cadena trabaja (lo que muestra el panel).
// origenes: los orígenes de cuentas («Fuentes» de la campaña) que alimenta, si produce cuentas.
// toma / deja: las etapas del registro (trabajo_tomar y trabajo_dejar).
// envia / atiende: los canales por los que manda y de los que lee las respuestas.
// avisos: lo que lo despierta además de los canales que atiende.
// sinReglas: todavía no tiene reglas publicadas en playbooks/: el gateway ya sabe qué hace, pero no
// se puede activar para un cliente hasta que las tenga (el vocero, docs/35 §11, entrega 8).
export const CATALOGO = {
  orquestador: { etapa: 'coordinacion', avisos: ['aprobaciones'], descripcion: 'El Director: plan del día, colas, aprobaciones y resumen.' },
  senales: { etapa: 'senales', origenes: ['apify'], toma: ['candidata'], deja: 'con_contactos',
    descripcion: 'Investiga la cuenta (Apify, la web) y elige a quién escribirle, con su mail o LinkedIn (ASCI).' },
  guardian_crm: { etapa: 'crm', origenes: ['hubspot'], toma: ['crm'], sincroniza: ['no_contactar'],
    descripcion: 'Trae las cuentas del segmento de HubSpot, sincroniza «No contactar» desde HubSpot y documenta allá lo que pasó.' },
  redactor: { etapa: 'textos', toma: ['con_contactos'], deja: 'con_textos',
    descripcion: 'Escribe los textos de LinkedIn y de correo de cada persona. No envía.' },
  linkedin: { etapa: 'canal', envia: ['linkedin'], atiende: ['linkedin'],
    descripcion: 'Carga en Dripify los textos ya escritos y atiende las respuestas de LinkedIn.' },
  correo: { etapa: 'canal', envia: ['mail'], atiende: ['mail'],
    descripcion: 'Manda los mails ya escritos y atiende las respuestas de correo.' },
  vocero: { etapa: 'reporte', sinReglas: true, descripcion: 'Le contesta al equipo del cliente con los reportes, en sólo lectura.' },
};

export const BOTS = Object.keys(CATALOGO);
// El equipo con el que nace un cliente: guardian_crm se suma cuando tiene HubSpot.
export const BOTS_POR_DEFECTO = ['orquestador', 'senales', 'redactor', 'linkedin', 'correo'];

// Las etapas de una cuenta y la cola de las personas para el CRM.
export const ETAPAS_CUENTA = ['candidata', 'con_contactos', 'con_textos', 'en_contacto', 'descartada'];
export const ETAPAS_TOMAR = ['candidata', 'con_contactos', 'crm'];

// A dónde puede pasar una cuenta desde cada etapa con trabajo_dejar. De «con_textos» a
// «en_contacto» la pasa el gateway cuando sale el primer mensaje (docs/35 §6).
export const PASOS = {
  candidata: ['con_contactos', 'descartada'],
  con_contactos: ['con_textos', 'descartada'],
};

const tiene = (bot, papel, valor) => (CATALOGO[bot]?.[papel] ?? []).includes(valor);

// Los orígenes de cuentas que algún bot alimenta.
export const ORIGENES = [...new Set(BOTS.flatMap((b) => CATALOGO[b].origenes ?? []))];
// Los bots del catálogo que traen cuentas de un origen, y si un bot es uno de ellos.
export const productoresDe = (origen) => BOTS.filter((b) => tiene(b, 'origenes', origen));
export const produce = (bot, origen) => tiene(bot, 'origenes', origen);
export const esProductor = (bot) => Boolean(CATALOGO[bot]?.origenes?.length);
// De qué etapas toma trabajo un bot ([] si el catálogo no le fija ninguna).
export const tomaDe = (bot) => CATALOGO[bot]?.toma ?? [];

// Quién atiende las respuestas de un canal ('mail', 'linkedin') en un equipo, y quién envía por él.
export const quienAtiende = (bots = [], canal) => bots.find((b) => tiene(b, 'atiende', canal)) ?? null;
export const quienEnvia = (bots = [], canal) => bots.find((b) => tiene(b, 'envia', canal)) ?? null;
// Los bots del catálogo que pueden atender un canal: para preguntarle a la base por cualquiera.
export const losQueAtienden = (canal) => BOTS.filter((b) => tiene(b, 'atiende', canal));

// Qué despierta a cada bot en un equipo: las respuestas de los canales que atiende y sus avisos
// propios. Devuelve fuentes: 'correo', 'linkedin', 'aprobaciones'.
const FUENTE_DE_CANAL = { mail: 'correo', linkedin: 'linkedin' };
export function fuentesDe(bot, bots = []) {
  const out = [];
  for (const [canal, fuente] of Object.entries(FUENTE_DE_CANAL)) if (quienAtiende(bots, canal) === bot) out.push(fuente);
  return [...out, ...(CATALOGO[bot]?.avisos ?? [])];
}
// Los bots que pueden tener un despertador.
export const BOTS_CON_AVISO = BOTS.filter((b) => CATALOGO[b].atiende?.length || CATALOGO[b].avisos?.length);

export const sinReglas = (bots = []) => bots.filter((b) => CATALOGO[b]?.sinReglas);

// Los bots que le faltan a un cliente para trabajar una campaña: quien trae sus cuentas (según su
// origen; una «Lista del cliente» no tiene, sus cuentas las carga el gateway), quien busca los
// contactos, el redactor y quien envía por cada canal de la campaña (su perfil de LinkedIn, sus
// buzones). tipo: el de TIPOS (ajustes.mjs) de la campaña. Devuelve [{ bot, motivo }].
export function faltanEnLaCadena(bots = [], campana = {}, tipo = {}) {
  const activos = new Set(bots);
  const faltan = [];
  const origen = campana.ajustes?.origen_cuentas;
  if (!tipo.lista && origen) {
    const ps = productoresDe(origen);
    if (ps.length && !ps.some((b) => activos.has(b))) faltan.push({ bot: ps[0], motivo: `trae las cuentas (origen: ${origen})` });
  }
  const deContactos = BOTS.filter((b) => tiene(b, 'toma', 'candidata'));
  if (!deContactos.some((b) => activos.has(b)) && !faltan.some((f) => deContactos.includes(f.bot))) {
    faltan.push({ bot: deContactos[0], motivo: 'busca a quién escribirle en cada cuenta' });
  }
  if (!activos.has('redactor')) faltan.push({ bot: 'redactor', motivo: 'escribe los textos' });
  if (campana.dripify_perfil && !quienEnvia(bots, 'linkedin')) faltan.push({ bot: 'linkedin', motivo: 'carga los textos en Dripify (la campaña tiene perfil de LinkedIn)' });
  if ((campana.buzones ?? []).length && !quienEnvia(bots, 'mail')) faltan.push({ bot: 'correo', motivo: 'manda los mails (la campaña tiene buzones)' });
  return faltan;
}
