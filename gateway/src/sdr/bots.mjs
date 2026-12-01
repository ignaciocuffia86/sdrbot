// El catálogo de bots del SDR (docs/34): un bot por tarea, igual en todos los clientes. Cada cliente
// activa su combo (sdr.cliente_config.bots_activos) y el gateway sabe qué hace cada uno, de qué etapa
// toma trabajo y a cuál lo deja. Con eso no deja activar una campaña si falta un bot de su cadena.

// etapa: en qué parte de la cadena trabaja. toma/deja: las etapas del registro (trabajo_tomar y
// trabajo_dejar). origen: para un productor, el origen de las cuentas («Fuentes» de la campaña) que
// alimenta.
export const CATALOGO = {
  orquestador: { etapa: 'coordinacion', descripcion: 'Plan del día, cupos por etapa, colas, aprobaciones y resumen.' },
  prospector: { etapa: 'todo', legado: true,
    descripcion: 'El de antes: busca cuentas, elige a quién, revela, escribe y manda. Se reemplaza por los bots de tarea única.' },
  buscador_avisos: { etapa: 'productor', origen: 'avisos_asci', deja: 'candidata',
    descripcion: 'Cuentas con avisos de empleo recientes en ASCI, con la señal de la campaña.' },
  scraper_apify: { etapa: 'productor', origen: 'apify', deja: 'candidata',
    descripcion: 'Cuentas desde un actor de Apify, con la entrada de la campaña y su tope por día.' },
  segmentador_hubspot: { etapa: 'productor', origen: 'hubspot', deja: 'candidata',
    descripcion: 'Cuentas del segmento que dice la campaña, en el HubSpot del cliente. Sólo lee.' },
  contactos_asci: { etapa: 'contactos', toma: 'candidata', deja: 'con_contactos',
    descripcion: 'Para cada cuenta candidata, a quién escribirle (por los cargos de la campaña) y su mail o LinkedIn, con ASCI.' },
  redactor: { etapa: 'primer_contacto', toma: 'con_contactos', deja: 'en_contacto',
    descripcion: 'El primer mail y los textos de LinkedIn de cada persona, con un solo ángulo; pide aprobación en calibración y manda.' },
  seguimiento: { etapa: 'conversacion', descripcion: 'Respuestas, positivos y derivación.' },
  whatsapp: { etapa: 'conversacion', descripcion: 'El turno de WhatsApp.' },
  documentador_crm: { etapa: 'crm', toma: 'crm', descripcion: 'Escribe en el CRM del cliente lo que dice su regla: contactados, respuestas, positivos.' },
};

export const BOTS = Object.keys(CATALOGO);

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
// Con el prospector de antes no falta nada: hace la cadena entera. tipo: el de TIPOS (ajustes.mjs)
// de la campaña. Devuelve [{ bot, motivo }].
export function faltanEnLaCadena(bots = [], campana = {}, tipo = {}) {
  const activos = new Set(bots);
  if (activos.has('prospector')) return [];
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
