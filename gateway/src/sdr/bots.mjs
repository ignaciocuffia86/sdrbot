// El catálogo de bots del SDR (docs/34 y docs/35 §4). Cada cliente activa su equipo
// (sdr.cliente_config.bots_activos) y el gateway sabe qué hace cada bot por sus papeles, no por su
// nombre: de qué origen trae cuentas, de qué etapa toma trabajo, por qué canal envía y qué canal
// atiende. Con eso no deja activar una campaña si falta un bot de su cadena, y el reloj y los
// despertadores saben a quién le toca cada cosa en cada cliente.
//
// Dos equipos conviven: por etapa (docs/34: productores, contactos_asci, redactor, seguimiento,
// documentador_crm) y por canal (docs/35: senales, guardian_crm, redactor, linkedin, correo, vocero).

// etapa: en qué parte de la cadena trabaja (lo que muestra el panel).
// origenes: los orígenes de cuentas («Fuentes» de la campaña) que alimenta, si produce cuentas.
// toma / deja: las etapas del registro (trabajo_tomar y trabajo_dejar).
// envia / atiende: los canales por los que manda y de los que lee las respuestas.
// avisos: lo que lo despierta además de los canales que atiende.
// sinReglas: todavía no tiene reglas publicadas en playbooks/ (docs/35 §11, entrega 4): el gateway ya
// sabe qué hace, pero no se puede activar para un cliente hasta que las tenga.
export const CATALOGO = {
  orquestador: { etapa: 'coordinacion', avisos: ['aprobaciones'], descripcion: 'Plan del día, cupos por etapa, colas, aprobaciones y resumen.' },
  prospector: { etapa: 'todo', legado: true,
    descripcion: 'El de antes: busca cuentas, elige a quién, revela, escribe y manda. Se reemplaza por los bots de tarea única.' },
  buscador_avisos: { etapa: 'productor', origenes: ['avisos_asci'], deja: 'candidata',
    descripcion: 'Cuentas con avisos de empleo recientes en ASCI, con la señal de la campaña.' },
  scraper_apify: { etapa: 'productor', origenes: ['apify'], deja: 'candidata',
    descripcion: 'Cuentas desde un actor de Apify, con la entrada de la campaña y su tope por día.' },
  segmentador_hubspot: { etapa: 'productor', origenes: ['hubspot'], deja: 'candidata',
    descripcion: 'Cuentas del segmento que dice la campaña, en el HubSpot del cliente. Sólo lee.' },
  contactos_asci: { etapa: 'contactos', toma: ['candidata'], deja: 'con_contactos',
    descripcion: 'Para cada cuenta candidata, a quién escribirle (por los cargos de la campaña) y su mail o LinkedIn, con ASCI.' },
  redactor: { etapa: 'primer_contacto', toma: ['con_contactos'], deja: 'en_contacto',
    descripcion: 'El primer mail y los textos de LinkedIn de cada persona, con un solo ángulo; pide aprobación en calibración y manda.' },
  seguimiento: { etapa: 'conversacion', atiende: ['mail', 'linkedin'], descripcion: 'Respuestas, positivos y derivación.' },
  whatsapp: { etapa: 'conversacion', descripcion: 'El turno de WhatsApp.' },
  documentador_crm: { etapa: 'crm', toma: ['crm'], descripcion: 'Escribe en el CRM del cliente lo que dice su regla: contactados, respuestas, positivos.' },
  // El equipo por canal (docs/35).
  senales: { etapa: 'senales', equipo: 'canal', sinReglas: true, origenes: ['apify'], toma: ['candidata'], deja: 'con_contactos',
    descripcion: 'Investiga la cuenta (Apify, la web) y elige a quién escribirle, con su mail o LinkedIn (ASCI).' },
  guardian_crm: { etapa: 'crm', equipo: 'canal', sinReglas: true, origenes: ['hubspot'], toma: ['crm'], sincroniza: ['no_contactar'],
    descripcion: 'Trae las cuentas del segmento de HubSpot, sincroniza «No contactar» desde HubSpot y documenta allá lo que pasó.' },
  linkedin: { etapa: 'canal', equipo: 'canal', sinReglas: true, envia: ['linkedin'], atiende: ['linkedin'],
    descripcion: 'Carga en Dripify los textos ya escritos y atiende las respuestas de LinkedIn.' },
  correo: { etapa: 'canal', equipo: 'canal', sinReglas: true, envia: ['mail'], atiende: ['mail'],
    descripcion: 'Manda los mails ya escritos y atiende las respuestas de correo.' },
  vocero: { etapa: 'reporte', equipo: 'canal', sinReglas: true, descripcion: 'Le contesta al equipo del cliente con los reportes, en sólo lectura.' },
};

export const BOTS = Object.keys(CATALOGO);

// Las etapas de una cuenta y la cola de las personas para el CRM.
export const ETAPAS_CUENTA = ['candidata', 'con_contactos', 'con_textos', 'en_contacto', 'descartada'];
export const ETAPAS_TOMAR = ['candidata', 'con_contactos', 'crm'];

// A dónde puede pasar una cuenta desde cada etapa con trabajo_dejar. De «con_contactos» pasa a
// «en_contacto» cuando el redactor envía, o a «con_textos» cuando otro bot envía (docs/35 §6): de
// ahí a «en_contacto» la pasa el gateway cuando sale el primer mensaje.
export const PASOS = {
  candidata: ['con_contactos', 'descartada'],
  con_contactos: ['en_contacto', 'con_textos', 'descartada'],
};

const tiene = (bot, papel, valor) => (CATALOGO[bot]?.[papel] ?? []).includes(valor);

// Los bots del catálogo que traen cuentas de un origen, y si un bot es uno de ellos.
export const productoresDe = (origen) => BOTS.filter((b) => tiene(b, 'origenes', origen || 'avisos_asci'));
export const produce = (bot, origen) => tiene(bot, 'origenes', origen || 'avisos_asci');
export const esProductor = (bot) => Boolean(CATALOGO[bot]?.origenes?.length);
// De qué etapas toma trabajo un bot ([] si el catálogo no le fija ninguna).
export const tomaDe = (bot) => CATALOGO[bot]?.toma ?? [];

// Quién atiende las respuestas de un canal ('mail', 'linkedin') en un equipo, y quién envía por él.
// Sin un bot de canal, envía el redactor (o el prospector), como siempre.
export const quienAtiende = (bots = [], canal) => bots.find((b) => tiene(b, 'atiende', canal)) ?? null;
export const quienEnvia = (bots = [], canal) => bots.find((b) => tiene(b, 'envia', canal)) ?? null;
// Los bots del catálogo que pueden atender un canal: para preguntarle a la base por cualquiera.
export const losQueAtienden = (canal) => BOTS.filter((b) => tiene(b, 'atiende', canal));
// Un bot escribe y otro envía (docs/35 §6): vale cuando el equipo tiene un bot de canal.
export const envioPorCanal = (bots = []) => bots.some((b) => CATALOGO[b]?.envia?.length);

// Qué despierta a cada bot en un equipo: las respuestas de los canales que atiende (si es el que
// las atiende en ese equipo) y sus avisos propios. Devuelve fuentes: 'correo', 'linkedin', 'aprobaciones'.
const FUENTE_DE_CANAL = { mail: 'correo', linkedin: 'linkedin' };
export function fuentesDe(bot, bots = []) {
  const out = [];
  for (const [canal, fuente] of Object.entries(FUENTE_DE_CANAL)) if (quienAtiende(bots, canal) === bot) out.push(fuente);
  return [...out, ...(CATALOGO[bot]?.avisos ?? [])];
}
// Los bots que pueden tener un despertador.
export const BOTS_CON_AVISO = BOTS.filter((b) => CATALOGO[b].atiende?.length || CATALOGO[b].avisos?.length);

// Equipos que no se mezclan (docs/35 §4): dos bots con el mismo papel se pisan.
const NO_SE_MEZCLAN = [
  ['seguimiento', ['linkedin', 'correo'], 'los tres atienden las respuestas'],
  ['prospector', ['senales', 'linkedin', 'correo'], 'el prospector hace la cadena entera'],
  ['senales', ['scraper_apify', 'contactos_asci'], 'senales ya trae las cuentas de Apify y busca los contactos'],
  ['guardian_crm', ['segmentador_hubspot', 'documentador_crm'], 'guardian_crm ya lee el segmento de HubSpot y documenta'],
];
export const sinReglas = (bots = []) => bots.filter((b) => CATALOGO[b]?.sinReglas);
// Devuelve [{ bot, con, motivo }]; vacío si el equipo es coherente.
export function rosterIncoherente(bots = []) {
  const activos = new Set(bots);
  return NO_SE_MEZCLAN.filter(([a]) => activos.has(a))
    .map(([a, otros, motivo]) => ({ bot: a, con: otros.filter((b) => activos.has(b)), motivo }))
    .filter((x) => x.con.length);
}

// Los bots que le faltan a un cliente para trabajar una campaña: su productor (según su origen; una
// «Lista del cliente» no tiene, sus cuentas las carga el gateway), un bot de contactos y el redactor.
// Con el prospector de antes no falta nada: hace la cadena entera. Con un equipo por canal, además,
// quien envía por cada canal de la campaña (su perfil de LinkedIn, sus buzones). tipo: el de TIPOS
// (ajustes.mjs) de la campaña. Devuelve [{ bot, motivo }].
export function faltanEnLaCadena(bots = [], campana = {}, tipo = {}) {
  const activos = new Set(bots);
  if (activos.has('prospector')) return [];
  const faltan = [];
  const porCanal = envioPorCanal(bots);
  // El bot que se sugiere cuando falta un papel: el del equipo que el cliente ya usa.
  const sugerido = (candidatos) => candidatos.find((b) => (CATALOGO[b].equipo === 'canal') === porCanal) ?? candidatos[0];
  if (!tipo.sinSenal) {
    const origen = campana.ajustes?.origen_cuentas || 'avisos_asci';
    const ps = productoresDe(origen);
    if (ps.length && !ps.some((b) => activos.has(b))) faltan.push({ bot: sugerido(ps), motivo: `trae las cuentas (origen: ${origen})` });
  }
  const deContactos = BOTS.filter((b) => tiene(b, 'toma', 'candidata'));
  if (!deContactos.some((b) => activos.has(b))) faltan.push({ bot: sugerido(deContactos), motivo: 'busca a quién escribirle en cada cuenta' });
  if (!activos.has('redactor')) faltan.push({ bot: 'redactor', motivo: porCanal ? 'escribe los textos' : 'escribe y manda el primer contacto' });
  if (porCanal) {
    if (campana.dripify_perfil && !quienEnvia(bots, 'linkedin')) faltan.push({ bot: 'linkedin', motivo: 'carga los textos en Dripify (la campaña tiene perfil de LinkedIn)' });
    if ((campana.buzones ?? []).length && !quienEnvia(bots, 'mail')) faltan.push({ bot: 'correo', motivo: 'manda los mails (la campaña tiene buzones)' });
  }
  return faltan;
}
