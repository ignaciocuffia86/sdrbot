// El catálogo de bots del SDR (docs/34): un bot por tarea, igual en todos los clientes. Cada cliente
// tiene su combo (sdr.cliente_config.bots_activos) y el gateway sabe qué hace cada uno, de qué etapa
// toma trabajo y a cuál lo deja. Con eso no deja activar una campaña si falta un bot de su cadena.

// etapa: en qué parte de la cadena trabaja. toma/deja: las etapas del registro (trabajo_tomar y
// trabajo_dejar). origen: para un productor, el origen de las cuentas («Fuentes» de la campaña) que
// alimenta. conectores: los que necesita en su cuenta de Grok, además de SDRBOT.
export const CATALOGO = {
  orquestador: { etapa: 'coordinacion', conectores: [],
    descripcion: 'Plan del día, colas, aprobaciones y resumen. Es el único que habla con el operador.' },
  buscador_avisos: { etapa: 'productor', origen: 'avisos_asci', deja: 'candidata', conectores: ['asci'],
    descripcion: 'Cuentas con avisos de empleo recientes en ASCI, con la señal de la campaña.' },
  scraper_apify: { etapa: 'productor', origen: 'apify', deja: 'candidata', conectores: ['apify'],
    descripcion: 'Cuentas desde un actor de Apify, con la entrada de la campaña y su tope por día.' },
  segmentador_hubspot: { etapa: 'productor', origen: 'hubspot', deja: 'candidata', conectores: ['hubspot'],
    descripcion: 'Cuentas del segmento que dice la campaña, en el HubSpot del cliente. Sólo lee.' },
  contactos_asci: { etapa: 'contactos', toma: 'candidata', deja: 'con_contactos', conectores: ['asci'],
    descripcion: 'Para cada cuenta candidata, a quién escribirle (por los cargos de la campaña) y su mail o LinkedIn, con ASCI.' },
  redactor: { etapa: 'primer_contacto', toma: 'con_contactos', deja: 'en_contacto', conectores: [],
    descripcion: 'El primer mail y los textos de LinkedIn de cada persona, con un solo ángulo, y los seguimientos por mail.' },
  seguimiento: { etapa: 'conversacion', conectores: [], descripcion: 'Respuestas, positivos y derivación.' },
  whatsapp: { etapa: 'conversacion', conectores: [], descripcion: 'El turno de WhatsApp.' },
  documentador_crm: { etapa: 'crm', toma: 'crm', conectores: ['hubspot'],
    descripcion: 'Deja en el HubSpot del cliente lo que pasó con cada persona: contacto, empresa y una nota.' },
};

export const BOTS = Object.keys(CATALOGO);

// Los combos de partida (docs/34 §2). Se elige uno en el alta y se le suman o sacan bots sueltos.
const BASE = ['orquestador', 'contactos_asci', 'redactor', 'seguimiento'];
export const COMBOS = {
  senal_asci: { titulo: 'Señal en avisos de ASCI', bots: ['orquestador', 'buscador_avisos', 'contactos_asci', 'redactor', 'seguimiento'],
    descripcion: 'Cuentas con avisos de empleo recientes en ASCI (BairesQA).' },
  hubspot_apify: { titulo: 'HubSpot y Apify, con CRM', bots: ['orquestador', 'segmentador_hubspot', 'scraper_apify', 'contactos_asci', 'redactor', 'seguimiento', 'documentador_crm'],
    descripcion: 'Un segmento del HubSpot del cliente y un actor de Apify, y lo que pasa queda en su HubSpot (Crombie).' },
  lista_cliente: { titulo: 'Lista del cliente', bots: BASE,
    descripcion: 'Sólo las cuentas que el cliente carga desde un archivo.' },
};
export const COMBO_POR_DEFECTO = 'senal_asci';

// El combo que coincide exacto con estos bots, o null (uno armado a mano).
export function comboDe(bots = []) {
  const set = new Set(bots);
  return Object.keys(COMBOS).find((k) => COMBOS[k].bots.length === set.size && COMBOS[k].bots.every((b) => set.has(b))) ?? null;
}

// Los bots de un combo más los sueltos que se suman, sin repetir y en el orden del catálogo.
export function botsDelCombo(combo, extra = []) {
  const set = new Set([...(COMBOS[combo]?.bots ?? []), ...extra]);
  return BOTS.filter((b) => set.has(b));
}

// Los conectores que tiene que tener la cuenta de Grok del cliente con estos bots.
export const conectoresDe = (bots = []) => [...new Set(bots.flatMap((b) => CATALOGO[b]?.conectores ?? []))];

// Las etapas de una cuenta y la cola de las personas para el CRM.
export const ETAPAS_CUENTA = ['candidata', 'con_contactos', 'en_contacto', 'descartada'];
export const ETAPAS_TOMAR = ['candidata', 'con_contactos', 'crm'];

// A dónde puede pasar una cuenta desde cada etapa con trabajo_dejar.
export const PASOS = {
  candidata: ['con_contactos', 'descartada'],
  con_contactos: ['en_contacto', 'descartada'],
};

export const productorDe = (origen) => BOTS.find((b) => CATALOGO[b].origen === (origen || 'avisos_asci')) ?? null;
export const esProductor = (bot) => CATALOGO[bot]?.etapa === 'productor';

// Los bots que le faltan a un cliente para trabajar una campaña: su productor (según su origen; una
// «Lista del cliente» no tiene, sus cuentas las carga el gateway), un bot de contactos y el redactor.
// tipo: el de TIPOS (ajustes.mjs) de la campaña. Devuelve [{ bot, motivo }].
export function faltanEnLaCadena(bots = [], campana = {}, tipo = {}) {
  const activos = new Set(bots);
  const faltan = [];
  if (!tipo.sinSenal) {
    const origen = campana.ajustes?.origen_cuentas || 'avisos_asci';
    const p = productorDe(origen);
    if (p && !activos.has(p)) faltan.push({ bot: p, motivo: `trae las cuentas (origen: ${origen})` });
  }
  if (!BOTS.some((b) => CATALOGO[b].etapa === 'contactos' && activos.has(b))) {
    faltan.push({ bot: 'contactos_asci', motivo: 'busca a quién escribirle en cada cuenta' });
  }
  if (!activos.has('redactor')) faltan.push({ bot: 'redactor', motivo: 'escribe y manda el primer contacto' });
  return faltan;
}

// Los bots que necesitan estas campañas (las activas o en borrador): la base más el productor de
// cada una. Es lo que el panel sugiere cuando el combo no alcanza.
export function botsSugeridos(campanas = [], tipos = {}) {
  const set = new Set(BASE);
  for (const k of campanas) {
    const tipo = tipos[k.tipo] ?? {};
    if (tipo.sinSenal) continue;
    const p = productorDe(k.ajustes?.origen_cuentas);
    if (p) set.add(p);
  }
  return BOTS.filter((b) => set.has(b));
}
