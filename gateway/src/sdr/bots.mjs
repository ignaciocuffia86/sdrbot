// Los bots del SDR (docs/36): cinco, cada uno con una tarea. Se coordinan por el registro (en qué
// etapa está cada cuenta) y por el grupo «SDR · bots» de Grok; lo que decide cada uno está en sus
// reglas, que se editan en el panel.

export const CATALOGO = {
  orquestador: { descripcion: 'Plan del día, aprobaciones y resumen. Es el único que habla con el operador.' },
  prospector: { descripcion: 'Arma las cuentas a trabajar desde las fuentes de cada campaña (HubSpot, Apify, ASCI, la lista del cliente).' },
  enrichment: { descripcion: 'Para cada cuenta, a quién escribirle y su mail o LinkedIn, con ASCI.' },
  copywriter: { descripcion: 'El primer contacto y los seguimientos de cada persona, con la voz de quien firma, por correo y LinkedIn.' },
  followup: { descripcion: 'Las respuestas, los positivos y el estado de cada persona en el CRM del cliente.' },
};

export const BOTS = Object.keys(CATALOGO);

// En qué etapa está una cuenta (la deja cada bot en el registro).
export const ETAPAS_CUENTA = ['candidata', 'con_contactos', 'en_contacto', 'descartada'];
