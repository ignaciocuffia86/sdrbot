// Los ajustes de un cliente que se editan en el panel: qué campos hay, en qué nivel viven
// (Empresa o campaña, docs/21 §6.2), quién puede tocar cada uno y cómo se validan.
//
// Dos esquemas sobre el mismo validador:
//   - EMPRESA: quién es la empresa, igual para todas las campañas (sdr.cliente_config.ajustes).
//   - CAMPAÑA: todo lo demás, de cada campaña (sdr.campana.ajustes) y sus columnas (estado, fechas,
//     volumen…). Desde la migración 024 el tono, el idioma, los casos, las objeciones, las
//     exclusiones y quién toma a los interesados son sólo de la campaña: una campaña en inglés y
//     otra en español no comparten nada de eso (docs/21 §6.2).

import { GatewayError } from '../errors.mjs';
import { faltanEnLaCadena } from './bots.mjs';

const invalido = (msg) => new GatewayError('invalid_request', msg, 400);
const prohibido = (msg) => new GatewayError('forbidden', msg, 403);

// ---------------------------------------------------------------- definiciones

// Quién edita cada campo:
//   cliente: true        el usuario del cliente, siempre.
//   autogestion: true    el usuario del cliente si el cliente es autogestionado; si no, Biguá.
//   ninguno de los dos   sólo un operador de Biguá.
// Cada definición está una sola vez; los esquemas de abajo la usan con su bloque.
// opcional: true  el panel lo pliega en «Más opciones» de su sección (se abre solo si tiene valor):
//                   lo que casi nunca se toca o no hace falta para activar una campaña.
const DEF = {
  nombre_comercial: { titulo: 'Nombre comercial', tipo: 'texto', max: 120, cliente: true,
    ayuda: 'Cómo se presenta la empresa en los mails.' },
  descripcion: { titulo: 'Qué hace la empresa', tipo: 'parrafo', max: 1500, cliente: true,
    ayuda: 'La descripción general, la misma para todas las campañas. Lo que se ofrece en cada campaña va en su «Propuesta».' },
  propuesta: { titulo: 'Propuesta', tipo: 'parrafo', max: 1500, cliente: true,
    ayuda: 'Qué se ofrece en esta campaña, para qué sirve y por qué ahora. Sin precios, plazos ni resultados que no estén confirmados: los bots no los inventan, pero repiten lo que diga acá.' },
  tono: { titulo: 'Tono', tipo: 'parrafo', max: 600, cliente: true,
    ayuda: 'Cómo se escribe en esta campaña: formal o cercano, técnico o comercial, qué evitar. Con «Ejemplos de cómo escribimos» cargados, Claude lo puede proponer desde el conector del SDR.' },
  // docs/37: mensajes y mails reales de quien firma, elegidos y anonimizados en el navegador al
  // subir un export de LinkedIn, un .mbox o un .eml. Son para tomar el tono, no para copiar.
  ejemplos_mensajes: { opcional: true, titulo: 'Ejemplos de cómo escribimos', tipo: 'textos', max: 1200, maxItems: 12, cliente: true,
    ayuda: 'Mensajes o mails reales de quien firma, que muestran cómo queremos sonar en esta campaña: hasta 12, de hasta 1200 caracteres cada uno, separados por una línea con «---». Se cargan a mano o desde un archivo (el export de LinkedIn, un .mbox o .eml, o un CSV): el archivo se lee en tu navegador y sólo se guardan los que elegís, sin nombres, mails, teléfonos ni links. Los bots toman el tono y la forma, nunca las frases ni los datos.' },
  idioma: { titulo: 'Idioma y trato', tipo: 'texto', max: 200, cliente: true,
    ayuda: 'En qué idioma se escribe en esta campaña y cómo se trata al prospecto. Por ejemplo: español, de vos en Argentina y de usted en Chile; o inglés. Hace falta para activarla.' },
  // La carga Biguá: va al pie de cada mail sin pasar por la aprobación de cada mensaje (Vercel
  // Security Review #31). Sin links: el pie no pasa por el control de links de la campaña.
  direccion_postal: { opcional: true, titulo: 'Dirección postal', tipo: 'parrafo', max: 300, cliente: false, sinLinks: true,
    ayuda: 'El nombre legal y la dirección física de la empresa, como van al pie de los mails a EE.UU. (la ley CAN-SPAM los exige). Por ejemplo: «Crombie LLC · 1234 Main St, Suite 100, Miami, FL 33131, USA». Sin links. Sólo se usa en las campañas con «Envíos a EE.UU. (CAN-SPAM)».' },
  firma: { titulo: 'Firma por defecto', tipo: 'parrafo', max: 400, cliente: true,
    ayuda: 'Para los buzones que no tienen firma propia (la firma de cada buzón se carga en Canales → Correo).' },
  prueba_social: { titulo: 'Casos y datos que se pueden citar', tipo: 'lista', max: 300, maxItems: 15, cliente: true,
    ayuda: 'Los de esta campaña, uno por renglón, con su fuente: «Banca: regresión de 5 días a 6 horas (caso publicado)». Es lo único que los bots citan como resultado. Para usar los mismos en otra campaña, duplicala.' },
  icp: { titulo: 'A quién le venden', tipo: 'parrafo', max: 1500, cliente: true,
    ayuda: 'País, industrias, tamaño y las señales que importan (por ejemplo, un nuevo responsable de tecnología o un cambio de proveedor).' },
  roles_objetivo: { titulo: 'Cargos a los que se escribe', tipo: 'lista', max: 120, maxItems: 25, cliente: true,
    ayuda: 'Uno por línea. Es la elección de a quién revelar en ASCI.' },
  excluir: { opcional: true, titulo: 'Tipos de empresa y cargos a evitar', tipo: 'lista', max: 300, maxItems: 25, cliente: true,
    ayuda: 'Los de esta campaña, uno por línea: tipos de empresa, rubros, cargos. Las empresas y personas puntuales a las que no se les escribe nunca, desde ninguna campaña, van en «No contactar» (Empresa).' },
  llamado_accion: { titulo: 'Qué le pedimos al prospecto', tipo: 'parrafo', max: 300, cliente: true,
    ayuda: 'El pedido del final del primer mail, por ejemplo «una charla de 20 minutos esta semana». Vacío: una pregunta que se conteste en una línea.' },
  links_permitidos: { opcional: true, titulo: 'Links que pueden ir en los mails', tipo: 'urls', max: 300, maxItems: 3, cliente: true,
    ayuda: 'Hasta 3, uno por línea, empezando con https://. Fuera de estos, los mails no llevan links (por ejemplo, el de inscripción a un webinar).' },
  objeciones: { opcional: true, titulo: 'Objeciones y cómo responderlas', tipo: 'lista', max: 600, maxItems: 20, cliente: true,
    ayuda: 'Las de esta campaña, una por línea: «lo que dicen»: cómo se responde.' },
  positivos: { titulo: 'Qué cuenta como respuesta positiva', tipo: 'lista', max: 120, maxItems: 15, cliente: true,
    ayuda: 'Uno por línea. Una respuesta positiva se contesta sólo con aprobación del operador.' },
  responsable_positivos: { titulo: 'Quién toma a los interesados', tipo: 'texto', max: 200, cliente: true,
    ayuda: 'El nombre de quien sigue con un interesado de esta campaña, por ejemplo «Ana Pérez» (el AM de la vertical o del territorio). Los bots lo nombran al proponer la reunión.' },
  responsable_email: { titulo: 'Mail de quien toma a los interesados', tipo: 'email', max: 254, cliente: true,
    ayuda: 'La casilla del dominio principal de quien toma a los interesados, por ejemplo ana@empresa.com. Va en copia en la respuesta a un interesado: desde ahí la conversación sigue con esa persona.' },
  derivacion: { opcional: true, titulo: 'Otros responsables, según el interesado', tipo: 'derivacion', max: 300, maxItems: 20, cliente: true,
    ayuda: 'Uno por renglón: «condición: Nombre <mail>». Por ejemplo «Chile: Augusto Pérez <augusto@empresa.com>» o «Banca y seguros: Ana Ruiz <ana@empresa.com>». Si un interesado cumple una condición, lo toma esa persona (va en copia); si no cumple ninguna, quien toma a los interesados de arriba.' },
  link_agenda: { opcional: true, titulo: 'Link de agenda', tipo: 'url', max: 300, cliente: true,
    ayuda: 'Para que un interesado elija horario (Calendly, HubSpot Meetings). Va sólo en la respuesta a un positivo, que siempre se aprueba antes.' },
  acepta_mails_extrapolados: { opcional: true, titulo: 'Acepta mails extrapolados', tipo: 'si_no', autogestion: true,
    ayuda: 'Si se le escribe a un mail deducido del patrón de la empresa y no verificado.' },
  can_spam: { opcional: true, titulo: 'Envíos a EE.UU. (CAN-SPAM)', tipo: 'si_no', cliente: false,
    ayuda: 'Si los mails de esta campaña van a EE.UU.: el gateway les agrega al pie el nombre y la dirección postal de la empresa (Empresa) y cómo darse de baja, en el idioma de la campaña, y la cabecera List-Unsubscribe. La activa Biguá; sin dirección postal la campaña no se activa.' },
  // Fuentes (docs/32 §6, docs/29): de dónde salen las cuentas y los contactos de la campaña. El
  // detalle va en las palabras y los nombres del cliente (su modelo de datos en HubSpot, su actor de
  // Apify): el bot lo interpreta con las reglas de cada fuente. Lo carga Biguá.
  origen_cuentas: { titulo: 'Origen de las cuentas', tipo: 'opcion', opciones: ['apify', 'hubspot'], cliente: false,
    etiquetas: { apify: 'Un actor de Apify', hubspot: 'El HubSpot del cliente' },
    ayuda: 'De dónde salen las cuentas a prospectar en una «Prospección por señal»: las trae senales con un actor de Apify, o guardian_crm de un segmento del HubSpot del cliente. Hace falta para activarla. Una «Lista del cliente» trabaja las cuentas de su archivo.' },
  origen_detalle: { titulo: 'Cómo se arman las cuentas en esa fuente', tipo: 'parrafo', max: 1500, cliente: false,
    ayuda: 'Con los nombres del cliente. HubSpot: qué objeto (empresas o contactos) y qué lista, propiedad o valor, por ejemplo «Empresas con la propiedad sdr_segmento = lending». Apify: el actor y su entrada, por ejemplo «actor: …; búsqueda: loan servicing; país: Estados Unidos». Hace falta para activarla.' },
  apify_tope_dia: { opcional: true, titulo: 'Corridas de Apify por día', tipo: 'numero', min: 1, max: 20, cliente: false,
    ayuda: 'Como máximo, cuántas veces por día se corre el actor de Apify para esta campaña (cada corrida cuesta). El gateway rechaza las de más. Vacío: 1.' },
  enriquecimiento: { opcional: true, titulo: 'De dónde salen los contactos', tipo: 'parrafo', max: 1000, cliente: false,
    ayuda: 'Cómo se encuentra a quién escribirle y sus datos. Vacío: ASCI (tomadores de decisión y revelar). Si se suma otra fuente, cuál y para qué, por ejemplo «ASCI; si no tiene el mail, Apollo».' },
  // La carnada (docs/35 §8.4): con qué propuesta sale esta campaña, para medirla aparte.
  carnada: { opcional: true, titulo: 'Carnada', tipo: 'texto', max: 40, cliente: false,
    ayuda: 'El nombre corto de la propuesta con la que sale esta campaña, por ejemplo «solucion» o «capacidad». Las métricas se abren por carnada: dos campañas con la misma se suman. La carga Biguá.' },
  // Los canales y la secuencia de la campaña (docs/39). Hace falta elegir los canales para activarla.
  canales: { titulo: 'Canales', tipo: 'opcion', opciones: ['correo', 'linkedin', 'linkedin_luego_correo', 'juntos'], autogestion: true,
    etiquetas: { correo: 'Sólo correo', linkedin: 'Sólo LinkedIn', linkedin_luego_correo: 'LinkedIn y después correo', juntos: 'Correo y LinkedIn a la vez' },
    ayuda: 'Por dónde sale la campaña. «LinkedIn y después correo» va un canal por vez: quien tiene LinkedIn arranca por ahí y pasa a correo si no acepta o no responde; quien no tiene LinkedIn arranca por correo.' },
  mails_secuencia: { titulo: 'Mails de la secuencia', tipo: 'numero', min: 1, max: 3, autogestion: true,
    ayuda: 'Cuántos mails le llegan a cada persona si no responde. Vacío: 3.' },
  dias_entre_mails: { titulo: 'Días hábiles entre mails', tipo: 'numero', min: 2, max: 15, autogestion: true,
    ayuda: 'Cuántos días hábiles se espera entre un mail y el siguiente. Vacío: 4.' },
  dias_sin_aceptar: { titulo: 'Días para aceptar la invitación', tipo: 'numero', min: 3, max: 30, autogestion: true,
    ayuda: 'Con LinkedIn: cuántos días desde la invitación se espera a que acepte. Después pasa a correo o, si la campaña va sólo por LinkedIn, queda sin respuesta. Vacío: 7.' },
  dias_sin_responder: { titulo: 'Días para responder por LinkedIn', tipo: 'numero', min: 3, max: 30, autogestion: true,
    ayuda: 'Con LinkedIn: si aceptó, cuántos días desde el mensaje 2 se espera una respuesta. Después pasa a correo o queda sin respuesta. Vacío: 7.' },
  // «No contactar» desde el CRM (docs/35 §8.1): con qué listas o propiedades del HubSpot del cliente
  // arma guardian_crm la lista. Lo acuerda Biguá con el cliente; el bot no supone nada que no esté acá.
  crm_no_contactar: { opcional: true, titulo: 'A quién no escribirle, según el CRM', tipo: 'parrafo', max: 1500, cliente: false,
    ayuda: 'Con los nombres del HubSpot del cliente, un criterio por renglón: clientes actuales, pipeline abierto, cuentas que trabaja otro proveedor y contactos marcados «No contactar», cada uno con su lista o su propiedad y valor. Por ejemplo «Clientes actuales: empresas con lifecyclestage = customer». Con esto guardian_crm sincroniza «No contactar» cada mañana; vacío, no sincroniza.' },
  acepta_mails_del_cliente: { opcional: true, titulo: 'Acepta los mails del archivo', tipo: 'si_no', autogestion: true,
    ayuda: 'En una campaña «Lista del cliente»: si el primer mail puede ir al mail que trae el archivo, sin verificarlo. Si no dice nada, sí.' },
  // El brief de la campaña (docs/40): lo que el cliente manda en presentaciones, one-pagers y guiones,
  // cargado en fichas y aprobado por él. El redactor elige una oferta por persona y sigue el guion;
  // el gateway controla que la oferta sea de la campaña y que las cifras estén entre lo citable.
  ofertas: { opcional: true, titulo: 'Ofertas', tipo: 'fichas', maxItems: 12, unico: 'clave', cliente: true,
    ayuda: 'Cuando la campaña vende más de una cosa: una ficha por oferta. El redactor elige una por persona, según su cargo y lo que se encontró de la cuenta, y la mantiene en toda la secuencia. Sin precios, plazos ni resultados que no estén confirmados.',
    campos: [
      { clave: 'nombre', titulo: 'Nombre', tipo: 'texto', max: 80, requerido: true },
      { clave: 'clave', titulo: 'Clave', tipo: 'texto', max: 40, slug: true,
        ayuda: 'Corta, en minúsculas y con guiones. Vacía, sale del nombre. Las métricas se abren por esta clave.' },
      { clave: 'dolor', titulo: 'Problema que resuelve', tipo: 'parrafo', max: 400, requerido: true,
        ayuda: 'Como lo diría el prospecto.' },
      { clave: 'solucion', titulo: 'Qué hacemos', tipo: 'parrafo', max: 400, requerido: true },
      { clave: 'beneficios', titulo: 'Qué gana', tipo: 'parrafo', max: 400 },
      { clave: 'para_quien', titulo: 'A qué cargos les habla', tipo: 'texto', max: 200 },
      { clave: 'cuando', titulo: 'Cuándo usarla', tipo: 'parrafo', max: 300,
        ayuda: 'Qué tiene que verse en la cuenta: una búsqueda abierta, un sistema, un tipo de empresa.' },
      { clave: 'gancho', titulo: 'Pregunta de entrada', tipo: 'texto', max: 200 },
    ] },
  oferta_entrada: { opcional: true, titulo: 'Oferta de entrada', tipo: 'texto', max: 40, cliente: true,
    ayuda: 'La clave de la oferta que se usa cuando nada de la cuenta apunta a otra. Con más de una oferta, hace falta para activar la campaña.' },
  primer_paso: { opcional: true, titulo: 'Primer paso que se puede ofrecer', tipo: 'fichas', maxItems: 3, unico: 'nombre', cliente: true,
    ayuda: 'Una demo, un assessment, un diagnóstico: algo concreto y de bajo riesgo para ofrecer antes de una reunión de venta. El redactor lo ofrece recién desde el paso que diga la ficha, con lo que incluye y sus condiciones tal cual.',
    campos: [
      { clave: 'nombre', titulo: 'Nombre', tipo: 'texto', max: 80, requerido: true },
      { clave: 'que_incluye', titulo: 'Qué incluye', tipo: 'parrafo', max: 400, requerido: true,
        ayuda: 'Duración, qué se lleva el prospecto, qué no hace falta de su lado.' },
      { clave: 'condiciones', titulo: 'Condiciones', tipo: 'texto', max: 200,
        ayuda: 'Si tiene costo, cupo o requisitos. Vacío: no se promete que sea gratis.' },
      { clave: 'desde', titulo: 'Desde qué paso se ofrece', tipo: 'opcion', opciones: ['mail-1', 'mail-2', 'mail-3', 'respuesta'],
        etiquetas: { 'mail-1': 'Desde el primer mail', 'mail-2': 'Desde el segundo mail', 'mail-3': 'En el último mail', respuesta: 'Sólo al responder a un interesado' } },
    ] },
  guion: { opcional: true, titulo: 'Guion de la secuencia', tipo: 'fichas', maxItems: 6, unico: 'paso', cliente: true,
    ayuda: 'Qué busca cada paso, en una o dos líneas: por ejemplo, el primer mail plantea el problema, el segundo trae un dato del rubro y el tercero ofrece el primer paso. El redactor escribe cada texto de cero siguiendo esta intención.',
    campos: [
      { clave: 'paso', titulo: 'Paso', tipo: 'opcion', requerido: true, opciones: ['linkedin-nota', 'linkedin-1', 'linkedin-2', 'mail-1', 'mail-2', 'mail-3'],
        etiquetas: { 'linkedin-nota': 'LinkedIn: nota de la invitación', 'linkedin-1': 'LinkedIn: mensaje 1', 'linkedin-2': 'LinkedIn: mensaje 2', 'mail-1': 'Mail 1', 'mail-2': 'Mail 2', 'mail-3': 'Mail 3' } },
      { clave: 'intencion', titulo: 'Qué busca', tipo: 'parrafo', max: 300, requerido: true },
    ] },
  vocabulario: { opcional: true, titulo: 'Vocabulario del rubro y lo que no se dice', tipo: 'lista', max: 200, maxItems: 20, cliente: true,
    ayuda: 'Uno por renglón: «members, no customers», «no nombrar competidores», «nunca "rip and replace"».' },
  datos_a_investigar: { opcional: true, titulo: 'Qué averiguar de cada cuenta', tipo: 'lista', max: 200, maxItems: 12, cliente: true,
    ayuda: 'Uno por renglón: lo que sirve para elegir la oferta y personalizar el mensaje, por ejemplo «qué core bancario usa» o «si tiene búsquedas abiertas de integraciones». Lo busca senales al investigar; si no aparece, no se supone.' },
  brief_aprobacion: { opcional: true, titulo: 'Aprobación del cliente', tipo: 'texto', max: 200, cliente: false,
    ayuda: 'Quién del cliente aprobó lo que dice esta campaña, cuándo y por qué medio: «Lara Gómez, 05/12, por mail». Con ofertas cargadas, hace falta para activarla y para que el redactor escriba. Se borra sola si cambia la propuesta, los casos, las ofertas, el primer paso, el guion o el vocabulario: hay que volver a registrarla.' },
};

// Lo que el cliente aprueba de una campaña con ofertas (docs/40): si cambia, la aprobación se cae.
export const CAMPOS_DEL_BRIEF = ['propuesta', 'prueba_social', 'ofertas', 'oferta_entrada', 'primer_paso', 'guion', 'vocabulario'];
export const definicionDe = (k) => DEF[k];

const armar = (lista) => lista.map(([clave, bloque, extra = {}]) => ({ clave, bloque, ...DEF[clave], ...extra }));

// ---------------------------------------------------------------- Empresa

// Sólo quién es la empresa y lo que vale para todas las campañas. Cómo habla, qué casos cita, qué
// objeciones contesta, a quién evita y quién toma a los interesados es de cada campaña.
export const BLOQUES_EMPRESA = [
  { clave: 'identidad', titulo: 'Identidad', ayuda: 'Quién es la empresa. Cómo habla, sus casos, sus objeciones y quién toma a los interesados van en cada campaña.' },
  { clave: 'voz', titulo: 'Firma', ayuda: 'La de los buzones que no tienen una propia.' },
  { clave: 'operacion', titulo: 'Operación', ayuda: 'Lo que vale para las campañas que no digan otra cosa.' },
];

export const CAMPOS_EMPRESA = armar([
  ['nombre_comercial', 'identidad'],
  ['descripcion', 'identidad'],
  ['direccion_postal', 'identidad'],
  ['firma', 'voz'],
  ['acepta_mails_extrapolados', 'operacion'],
  ['crm_no_contactar', 'operacion'],
]);

// ---------------------------------------------------------------- campaña

// Las secciones del editor de la campaña (docs/21 §3.2).
export const BLOQUES_CAMPANA = [
  { clave: 'objetivo', titulo: 'Objetivo', ayuda: 'Tipo, estado y fechas.' },
  { clave: 'propuesta', titulo: 'Propuesta', ayuda: 'Qué se ofrece en esta campaña, sus ofertas si son varias, y qué casos se citan.' },
  { clave: 'audiencia', titulo: 'Audiencia', ayuda: 'A quién se le escribe, a quién no y qué dispara el primer contacto. «No contactar», en Empresa, vale además para todas las campañas.' },
  { clave: 'fuentes', titulo: 'Fuentes', ayuda: 'De dónde salen las cuentas y los contactos: un actor de Apify o el HubSpot del cliente, con el detalle en las palabras del cliente. Lo configura Biguá.' },
  { clave: 'mensajes', titulo: 'Mensajes', ayuda: 'En qué idioma y con qué tono se escribe, qué se le pide al prospecto, qué primer paso se le puede ofrecer y qué links pueden ir.' },
  { clave: 'respuestas', titulo: 'Respuestas', ayuda: 'Qué es positivo, las objeciones y quién toma a los interesados.' },
  { clave: 'ritmo', titulo: 'Canales y ritmo', ayuda: 'Por qué canales sale y cómo es la secuencia, los buzones, el perfil de LinkedIn y el volumen.' },
  { clave: 'avanzado', titulo: 'Avanzado', ayuda: 'Lo que ajusta Biguá.' },
];

// Lo que la campaña cambia de Empresa: si la campaña no lo tiene, vale el de Empresa (decisión 9 y
// §6.2). La firma no: es del buzón (decisión 11). Desde la migración 024 es sólo esto: lo demás que
// se heredaba o se sumaba (tono, idioma, exclusiones, objeciones, interesados) es de la campaña.
export const HEREDABLES = ['acepta_mails_extrapolados'];

export const CAMPOS_CAMPANA = armar([
  ['propuesta', 'propuesta'],
  ['carnada', 'propuesta'],
  ['prueba_social', 'propuesta'],
  ['ofertas', 'propuesta'],
  ['oferta_entrada', 'propuesta'],
  ['brief_aprobacion', 'propuesta'],
  ['icp', 'audiencia'],
  ['roles_objetivo', 'audiencia'],
  ['excluir', 'audiencia'],
  ['datos_a_investigar', 'audiencia'],
  ['origen_cuentas', 'fuentes'],
  ['origen_detalle', 'fuentes'],
  ['apify_tope_dia', 'fuentes'],
  ['enriquecimiento', 'fuentes'],
  ['llamado_accion', 'mensajes', { ayuda: 'El pedido del final del primer mail. Vacío: el de su tipo de campaña.' }],
  ['primer_paso', 'mensajes'],
  ['guion', 'mensajes'],
  ['idioma', 'mensajes'],
  ['tono', 'mensajes'],
  ['ejemplos_mensajes', 'mensajes'],
  ['vocabulario', 'mensajes'],
  ['links_permitidos', 'mensajes'],
  ['can_spam', 'mensajes'],
  ['positivos', 'respuestas'],
  ['objeciones', 'respuestas'],
  ['responsable_positivos', 'respuestas'],
  ['responsable_email', 'respuestas'],
  ['derivacion', 'respuestas'],
  ['link_agenda', 'respuestas'],
  ['acepta_mails_extrapolados', 'ritmo'],
  ['acepta_mails_del_cliente', 'ritmo'],
  ['canales', 'ritmo'],
  ['mails_secuencia', 'ritmo'],
  ['dias_entre_mails', 'ritmo'],
  ['dias_sin_aceptar', 'ritmo'],
  ['dias_sin_responder', 'ritmo'],
]).map((c) => (HEREDABLES.includes(c.clave) ? { ...c, hereda: true } : c));

// Los tipos (docs/21 §4.2): el valor de «Qué le pedimos al prospecto» cuando la campaña no dice
// nada, y lo que hace falta para activarla.
export const TIPOS = {
  prospeccion: { titulo: 'Prospección por señal', llamado_accion: 'Una charla corta para ver si tiene sentido.' },
  // docs/27 §5.1: no busca cuentas; trabaja las que el cliente cargó desde un archivo.
  lista: { titulo: 'Lista del cliente', llamado_accion: 'Una charla corta para ver si tiene sentido.', lista: true },
};

// Las columnas de sdr.campana que se editan en el panel, con el mismo esquema de permisos
// (decisión 13). El tipo y la calibración son de Biguá; el tipo, además, no cambia una vez
// activa la campaña.
export const COLUMNAS_CAMPANA = [
  { clave: 'nombre', bloque: 'objetivo', titulo: 'Nombre', tipo: 'texto', max: 120, cliente: true },
  { clave: 'tipo', bloque: 'objetivo', titulo: 'Tipo', tipo: 'opcion', opciones: Object.keys(TIPOS), cliente: false },
  { clave: 'estado', bloque: 'objetivo', titulo: 'Estado', tipo: 'opcion', opciones: ['borrador', 'activa', 'pausada', 'terminada'], autogestion: true },
  { clave: 'inicio', opcional: true, bloque: 'objetivo', titulo: 'Inicio', tipo: 'fecha', autogestion: true },
  { clave: 'fin', opcional: true, bloque: 'objetivo', titulo: 'Fin', tipo: 'fecha', autogestion: true },
  { clave: 'buzones', bloque: 'ritmo', titulo: 'Buzones', tipo: 'ids', maxItems: 50, autogestion: true },
  { clave: 'cuentas_por_dia', bloque: 'ritmo', titulo: 'Cuentas nuevas por día', tipo: 'numero', min: 0, max: 100, autogestion: true },
  { clave: 'dripify_perfil', bloque: 'ritmo', titulo: 'Perfil de LinkedIn', tipo: 'texto', max: 41, cliente: false,
    ayuda: 'El perfil de LinkedIn (cuenta de Dripify) por el que sale esta campaña, si va por LinkedIn. Sin elegir, el principal.' },
  { clave: 'dripify_campana_id', opcional: true, bloque: 'ritmo', titulo: 'Campaña de Dripify', tipo: 'numero', min: 1, max: Number.MAX_SAFE_INTEGER, cliente: false },
  { clave: 'calibracion_mails', bloque: 'avanzado', titulo: 'Mails a calibrar', tipo: 'numero', min: 0, max: 500, cliente: false },
];

// ---------------------------------------------------------------- validación

const EMAIL = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

function urlValida(c, t) {
  let u = null;
  try { u = new URL(t); } catch { /* inválida */ }
  if (!u || u.protocol !== 'https:' || /\s/.test(t)) throw invalido(`«${c.titulo}» tiene que ser un link que empiece con https://.`);
  if (t.length > c.max) throw invalido(`«${c.titulo}» tiene ${t.length} caracteres; el máximo es ${c.max}.`);
  return t;
}

function renglones(c, v) {
  const items = (Array.isArray(v) ? v : String(v).split('\n')).map((x) => {
    if (typeof x !== 'string') throw invalido(`«${c.titulo}» tiene que ser una lista de textos.`);
    return x.trim();
  }).filter(Boolean);
  if (items.length > c.maxItems) throw invalido(`«${c.titulo}» tiene ${items.length} renglones; el máximo es ${c.maxItems}.`);
  return items;
}

// Los ejemplos escritos en el panel: separados por una línea que es sólo «---».
// Sin expresiones que vuelvan atrás sobre un renglón largo (Vercel Security Review #39): se recorre
// renglón por renglón, en tiempo lineal.
const renglonesDe = (t) => String(t).replace(/\r\n?/g, '\n').split('\n');
const esSeparador = (r) => { const x = r.trim(); return x.length >= 3 && !x.replaceAll('-', ''); };
export function partirTextos(t) {
  const out = [];
  let actual = [];
  for (const r of renglonesDe(t)) {
    if (esSeparador(r)) { out.push(actual.join('\n')); actual = []; } else actual.push(r);
  }
  out.push(actual.join('\n'));
  return out.map((x) => x.trim()).filter(Boolean);
}
// Un ejemplo prolijo: sin espacios al final de cada renglón y sin más de un renglón vacío seguido.
function normalizarTexto(x) {
  const out = [];
  let vacios = 0;
  for (const r of renglonesDe(x)) {
    const limpio = r.trimEnd();
    vacios = limpio ? 0 : vacios + 1;
    if (vacios < 2) out.push(limpio);
  }
  return out.join('\n').trim();
}

// Una clave corta: minúsculas, números y guiones («HELOC DTI Optimizer» → «heloc-dti-optimizer»).
export const slug = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function limpiarValor(c, v) {
  if (v === null || v === undefined) return undefined;
  switch (c.tipo) {
    case 'texto':
    case 'parrafo': {
      if (typeof v !== 'string') throw invalido(`«${c.titulo}» tiene que ser texto.`);
      const t = v.replace(/\r\n/g, '\n').trim();
      if (c.tipo === 'texto' && /[\n\u2028\u2029]/.test(t)) throw invalido(`«${c.titulo}» va en una sola línea.`);
      if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(t) || (c.tipo === 'texto' && t.includes('\t'))) {
        throw invalido(`«${c.titulo}» tiene caracteres de control.`);
      }
      if (t.length > c.max) throw invalido(`«${c.titulo}» tiene ${t.length} caracteres; el máximo es ${c.max}.`);
      if (c.sinLinks && /https?:|www\.|<|>/i.test(t)) throw invalido(`«${c.titulo}» no lleva links ni etiquetas.`);
      return t || undefined;
    }
    case 'lista': {
      const items = renglones(c, v);
      for (const x of items) if (x.length > c.max) throw invalido(`Un renglón de «${c.titulo}» pasa los ${c.max} caracteres.`);
      return items.length ? items : undefined;
    }
    case 'textos': {
      // Textos de varios renglones (docs/37): una lista, o un texto con los ejemplos separados por
      // una línea con «---» (como se escriben en el panel).
      // Los topes en bruto van antes de cualquier otro trabajo: lo que pasa de esto no se mira.
      const topeBruto = c.max * 2;
      if (typeof v === 'string' && v.length > topeBruto * c.maxItems) throw invalido(`«${c.titulo}» es demasiado largo.`);
      const lista = Array.isArray(v) ? v : typeof v === 'string' ? partirTextos(v) : null;
      if (!lista) throw invalido(`«${c.titulo}» tiene que ser una lista de textos.`);
      if (lista.length > c.maxItems * 2) throw invalido(`«${c.titulo}» tiene ${lista.length} ejemplos; el máximo es ${c.maxItems}.`);
      const items = lista.map((x) => {
        if (typeof x !== 'string') throw invalido(`«${c.titulo}» tiene que ser una lista de textos.`);
        if (x.length > topeBruto) throw invalido(`Un ejemplo de «${c.titulo}» tiene ${x.length} caracteres; el máximo es ${c.max}.`);
        const t = normalizarTexto(x);
        if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(t)) throw invalido(`Un ejemplo de «${c.titulo}» tiene caracteres de control.`);
        if (renglonesDe(t).some(esSeparador)) throw invalido(`Un ejemplo de «${c.titulo}» tiene una línea «---» adentro: es lo que separa un ejemplo del otro.`);
        if (t.length > c.max) throw invalido(`Un ejemplo de «${c.titulo}» tiene ${t.length} caracteres; el máximo es ${c.max}.`);
        return t;
      }).filter(Boolean);
      if (items.length > c.maxItems) throw invalido(`«${c.titulo}» tiene ${items.length} ejemplos; el máximo es ${c.maxItems}.`);
      return items.length ? [...new Set(items)] : undefined;
    }
    case 'urls': {
      const items = [...new Set(renglones(c, v).map((t) => urlValida(c, t)))];
      return items.length ? items : undefined;
    }
    case 'derivacion': {
      // «condición: Nombre <mail>», guardado así, normalizado: lo leen los bots y lo controla el gateway.
      const items = [...new Set(renglones(c, v).map((x) => {
        if (x.length > c.max) throw invalido(`Un renglón de «${c.titulo}» pasa los ${c.max} caracteres.`);
        const r = leerRegla(x);
        if (!r) throw invalido(`«${x.slice(0, 60)}» en «${c.titulo}»: va «condición: Nombre <mail>», por ejemplo «Chile: Ana Pérez <ana@empresa.com>».`);
        const linea = `${r.condicion}: ${r.nombre} <${r.email}>`;
        if (linea.length > c.max) throw invalido(`Un renglón de «${c.titulo}» pasa los ${c.max} caracteres.`);
        return linea;
      }))];
      return items.length ? items : undefined;
    }
    case 'email': {
      if (typeof v !== 'string') throw invalido(`«${c.titulo}» tiene que ser texto.`);
      const t = v.trim().toLowerCase();
      if (!t) return undefined;
      if (t.length > c.max || !EMAIL.test(t)) throw invalido(`«${c.titulo}» tiene que ser un mail, por ejemplo ana@empresa.com.`);
      return t;
    }
    case 'url': {
      if (typeof v !== 'string') throw invalido(`«${c.titulo}» tiene que ser texto.`);
      const t = v.trim();
      return t ? urlValida(c, t) : undefined;
    }
    case 'numero': {
      const n = typeof v === 'string' && v.trim() === '' ? undefined : Number(v);
      if (n === undefined) return undefined;
      if (!Number.isInteger(n) || n < c.min || n > c.max) throw invalido(`«${c.titulo}» va de ${c.min} a ${c.max}.`);
      return n;
    }
    case 'si_no':
      if (typeof v !== 'boolean') throw invalido(`«${c.titulo}» es sí o no.`);
      return v;
    case 'opcion':
      if (!c.opciones.includes(v)) throw invalido(`«${c.titulo}» es uno de: ${c.opciones.join(', ')}.`);
      return v;
    case 'fecha': {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))
          || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
        throw invalido(`«${c.titulo}» es una fecha AAAA-MM-DD.`);
      }
      return v;
    }
    case 'fichas': {
      // Una lista de fichas con sus campos (docs/40). Una ficha vacía no cuenta.
      if (!Array.isArray(v)) throw invalido(`«${c.titulo}» es una lista de fichas.`);
      if (v.length > c.maxItems * 2) throw invalido(`«${c.titulo}» va hasta ${c.maxItems}.`);
      const fichas = [];
      for (const x of v) {
        if (!x || typeof x !== 'object' || Array.isArray(x)) throw invalido(`Cada ficha de «${c.titulo}» lleva sus campos.`);
        const ajena = Object.keys(x).find((k) => !c.campos.some((s) => s.clave === k));
        if (ajena) throw invalido(`«${c.titulo}» no tiene el campo «${ajena.slice(0, 40)}».`);
        const f = {};
        for (const s of c.campos) {
          const limpio = limpiarValor({ ...s, titulo: `${s.titulo} (${c.titulo})` }, x[s.clave] === '' ? undefined : x[s.clave]);
          if (limpio !== undefined) f[s.clave] = limpio;
        }
        if (!Object.keys(f).length) continue;
        for (const s of c.campos.filter((y) => y.slug)) {
          f[s.clave] = slug(f[s.clave] ?? f.nombre ?? '').slice(0, s.max);
          if (!f[s.clave]) throw invalido(`Una ficha de «${c.titulo}» necesita nombre.`);
        }
        const falta = c.campos.find((s) => s.requerido && f[s.clave] === undefined);
        if (falta) throw invalido(`A una ficha de «${c.titulo}»${f.nombre ? ` («${f.nombre}»)` : ''} le falta «${falta.titulo}».`);
        fichas.push(Object.fromEntries(c.campos.filter((s) => f[s.clave] !== undefined).map((s) => [s.clave, f[s.clave]])));
      }
      if (fichas.length > c.maxItems) throw invalido(`«${c.titulo}» va hasta ${c.maxItems}.`);
      if (c.unico) {
        const vistos = new Set();
        for (const f of fichas) {
          const k = String(f[c.unico] ?? '').toLowerCase();
          if (vistos.has(k)) throw invalido(`«${c.titulo}» tiene dos fichas con el mismo ${c.campos.find((s) => s.clave === c.unico).titulo.toLowerCase()}: «${f[c.unico]}».`);
          vistos.add(k);
        }
      }
      return fichas.length ? fichas : undefined;
    }
    case 'ids': {
      if (!Array.isArray(v)) throw invalido(`«${c.titulo}» es una lista.`);
      const ids = [...new Set(v)];
      if (ids.length > c.maxItems) throw invalido(`«${c.titulo}» va hasta ${c.maxItems}.`);
      for (const x of ids) {
        if (typeof x !== 'string' || !/^[0-9a-f-]{36}$/i.test(x)) throw invalido(`«${c.titulo}» tiene un id inválido.`);
      }
      return ids;
    }
    default:
      return undefined;
  }
}

// Un renglón de «Otros responsables»: { condicion, nombre, email } o null si no tiene esa forma
// («condición: Nombre <mail>»). Sin regex sobre el renglón entero (un texto largo y mal formado no
// puede trabar el proceso): se corta por el último «<», el «>» del final y el último «:» antes del
// nombre, con un tope de largo antes de mirar nada.
export const MAX_REGLA = 300;
export function leerRegla(x) {
  const t = String(x ?? '');
  if (t.length > MAX_REGLA) return null;
  const limpio = t.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!limpio.endsWith('>')) return null;
  const abre = limpio.lastIndexOf('<');
  if (abre < 0) return null;
  const email = limpio.slice(abre + 1, -1).trim().toLowerCase();
  const antes = limpio.slice(0, abre);
  const dos = antes.lastIndexOf(':');
  if (dos < 0) return null;
  const condicion = antes.slice(0, dos).trim();
  const nombre = antes.slice(dos + 1).trim();
  if (!condicion || !nombre || /[<>]/.test(nombre) || /[<>]/.test(condicion)) return null;
  if (email.length > 254 || !EMAIL.test(email)) return null;
  return { condicion, nombre, email };
}

// Si el usuario puede cambiar un campo. esBigua: operador de Biguá; autogestion: el cliente es
// autogestionado (docs/21 §6, decisión 1).
export const editable = (c, { esBigua, autogestion = false }) => esBigua || c.cliente === true || (c.autogestion === true && autogestion);

const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Mezcla los cambios sobre los ajustes actuales según un esquema. Un campo vacío se borra; un
// campo que el usuario no puede tocar, o que no existe, se rechaza (mandar el mismo valor que ya
// tiene no cuenta como cambio). Las claves que no son del esquema (cargadas por la CLI) se
// conservan tal cual, al final.
function aplicar(campos, actuales, cambios, permiso) {
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) throw invalido('Faltan los ajustes.');
  const porClave = new Map(campos.map((c) => [c.clave, c]));
  const nuevo = { ...(actuales ?? {}) };
  for (const [k, v] of Object.entries(cambios)) {
    const c = porClave.get(k);
    if (!c) throw invalido(`No existe el campo «${k}».`);
    if (!editable(c, permiso)) {
      if (igual(v, nuevo[k])) continue;
      throw prohibido(`«${c.titulo}» lo cambia Biguá.`);
    }
    const limpio = limpiarValor(c, v);
    if (k === 'cuentas_por_dia' && !permiso.esBigua && permiso.tope != null && limpio !== nuevo[k]) {
      // Vacío, el orquestador usa su valor por defecto (10, playbooks/orquestador/diaria.md), que
      // puede pasar el tope: el cliente no lo puede dejar vacío.
      if (limpio === undefined) throw invalido(`«${c.titulo}» no puede quedar vacío: va de 0 a ${permiso.tope}, el tope que fijó Biguá para este cliente.`);
      if (limpio > permiso.tope) throw invalido(`«${c.titulo}» va hasta ${permiso.tope}: es el tope que fijó Biguá para este cliente.`);
    }
    if (limpio === undefined) delete nuevo[k];
    else nuevo[k] = limpio;
  }
  return ordenarSegun(campos, nuevo);
}

function ordenarSegun(campos, a) {
  const claves = new Set(campos.map((c) => c.clave));
  const out = {};
  for (const c of campos) if (a[c.clave] !== undefined) out[c.clave] = a[c.clave];
  for (const [k, v] of Object.entries(a)) if (!claves.has(k)) out[k] = v;
  return out;
}

export const aplicarCambiosEmpresa = (actuales, cambios, permiso) => aplicar(CAMPOS_EMPRESA, actuales, cambios, permiso);

// El formulario de Empresa del panel: lo común a todas las campañas; lo de cada campaña, en su
// campaña. Desde la migración 022 es uno solo (antes había uno de transición que editaba también lo
// de la «principal»).
export const FORMULARIO_EMPRESA = { bloques: BLOQUES_EMPRESA, campos: CAMPOS_EMPRESA, aplicar: aplicarCambiosEmpresa };
export const ordenarEmpresa = (a) => ordenarSegun(CAMPOS_EMPRESA, a);

// Los ajustes de una campaña.
export function aplicarCambiosCampana(actuales, cambios, permiso) {
  const nuevo = aplicar(CAMPOS_CAMPANA, actuales, cambios, permiso);
  // La oferta de entrada es una de las ofertas (docs/40 §3).
  if (nuevo.oferta_entrada !== undefined) {
    nuevo.oferta_entrada = slug(nuevo.oferta_entrada);
    const claves = (nuevo.ofertas ?? []).map((o) => o.clave);
    if (!claves.includes(nuevo.oferta_entrada)) {
      throw invalido(claves.length
        ? `«${DEF.oferta_entrada.titulo}» tiene que ser la clave de una de las ofertas: ${claves.join(', ')}.`
        : `«${DEF.oferta_entrada.titulo}» va con las ofertas cargadas.`);
    }
  }
  // Lo que el cliente aprobó cambió: la aprobación se cae, salvo que este mismo cambio registre otra.
  if (nuevo.brief_aprobacion !== undefined && igual(nuevo.brief_aprobacion, actuales?.brief_aprobacion)
      && CAMPOS_DEL_BRIEF.some((k) => !igual(nuevo[k], actuales?.[k]))) {
    delete nuevo.brief_aprobacion;
  }
  return nuevo;
}
export const ordenarCampana = (a) => ordenarSegun(CAMPOS_CAMPANA, a);

// Las columnas de una campaña (nombre, tipo, estado, fechas, buzones, volumen, Dripify,
// calibración). actual: la fila de hoy, o null para una campaña nueva. tope: el
// tope_cuentas_dia del cliente; otrasActivas: la suma de cuentas_por_dia de las demás campañas
// activas del cliente. Devuelve sólo las columnas que cambian, validadas. Con controlarTope: false
// no mira el tope, para que quien llama controle antes otra cosa (lo que falta para activar) y
// después llame a controlarTope.
export function aplicarColumnasCampana(actual, cambios, permiso, { tope = null, otrasActivas = 0, controlarTope: conTope = true } = {}) {
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) throw invalido('Faltan los datos de la campaña.');
  const porClave = new Map(COLUMNAS_CAMPANA.map((c) => [c.clave, c]));
  const out = {};
  for (const [k, v] of Object.entries(cambios)) {
    const c = porClave.get(k);
    if (!c) throw invalido(`No existe el campo «${k}».`);
    const antes = actual?.[k] instanceof Date ? fecha(actual[k]) : actual?.[k];
    if (!editable(c, permiso)) {
      if (igual(v, antes)) continue;
      throw prohibido(`«${c.titulo}» lo cambia Biguá.`);
    }
    const limpio = limpiarValor(c, v);
    if (k === 'nombre' && limpio === undefined) throw invalido('La campaña necesita un nombre.');
    if ((k === 'cuentas_por_dia' || k === 'calibracion_mails' || k === 'tipo') && limpio === undefined) {
      throw invalido(`«${c.titulo}» no puede quedar vacío.`);
    }
    if (!igual(limpio ?? null, antes ?? null)) out[k] = limpio ?? null;
  }
  if (!actual && !out.nombre) throw invalido('La campaña necesita un nombre.');

  const estadoAntes = actual?.estado ?? 'borrador';
  const estado = out.estado ?? estadoAntes;
  if ('tipo' in out && actual && estadoAntes !== 'borrador') {
    throw invalido('El tipo de una campaña no cambia una vez activada: duplicala como un borrador nuevo.');
  }
  if ('estado' in out) {
    if (!actual && estado !== 'borrador') throw invalido('Una campaña nueva arranca en borrador.');
    if (estadoAntes === 'terminada') throw invalido('Una campaña terminada no se reactiva: duplicala.');
    if (estado === 'borrador' && estadoAntes !== 'borrador') throw invalido('Una campaña que ya se activó no vuelve a borrador.');
  }
  if (actual?.estado === 'terminada' && Object.keys(out).length) {
    throw invalido('Una campaña terminada no se edita: duplicala.');
  }
  const inicio = out.inicio !== undefined ? out.inicio : actual?.inicio ?? null;
  const fin = out.fin !== undefined ? out.fin : actual?.fin ?? null;
  if (inicio && fin && fecha(inicio) > fecha(fin)) throw invalido('El fin de la campaña va después del inicio.');

  if (conTope) controlarTope(actual, out, { tope, otrasActivas });
  return out;
}

// Decisión 12: la suma de las activas no pasa el tope del cliente. Para tener más de una campaña
// activa, el tope tiene que estar cargado. Sólo mira si el cambio activa la campaña o le cambia el
// volumen estando activa.
export function controlarTope(actual, cambios, { tope = null, otrasActivas = 0 } = {}) {
  const estado = cambios.estado ?? actual?.estado ?? 'borrador';
  if (estado !== 'activa' || !('cuentas_por_dia' in cambios || 'estado' in cambios)) return;
  const cuentas = cambios.cuentas_por_dia ?? actual?.cuentas_por_dia ?? 0;
  if (tope == null && otrasActivas > 0) {
    throw invalido('Para tener más de una campaña activa, Biguá tiene que cargar el tope de cuentas por día del cliente.');
  }
  if (tope != null && otrasActivas + cuentas > tope) {
    throw invalido(`Las campañas activas sumarían ${otrasActivas + cuentas} cuentas por día; el tope del cliente es ${tope}.`);
  }
}

// pg devuelve las columnas date como Date a la medianoche local.
const dos = (n) => String(n).padStart(2, '0');
const fecha = (v) => (v instanceof Date ? `${v.getFullYear()}-${dos(v.getMonth() + 1)}-${dos(v.getDate())}` : String(v));

// Lo que le falta a una campaña para activarla (docs/21 §3.2: «una campaña no se puede activar con
// puntos pendientes»). campana: la fila con sus ajustes y buzones (lista de ids); empresa: los
// ajustes de Empresa; bots: los bots activos del cliente (sin el dato, no se controla la cadena).
// Devuelve [{ bloque, clave, mensaje }], vacío si se puede activar.
export function faltantesParaActivar(campana, empresa = {}, bots) {
  const a = campana.ajustes ?? {};
  const tipo = TIPOS[campana.tipo] ?? TIPOS.prospeccion;
  const faltan = [];
  const falta = (bloque, clave, mensaje) => faltan.push({ bloque, clave, mensaje });
  if (!a.propuesta) falta('propuesta', 'propuesta', 'Falta la propuesta de la campaña.');
  // Con ofertas (docs/40): cuál es la de entrada y la aprobación del cliente de lo que se va a decir.
  if (a.ofertas?.length) {
    if (a.ofertas.length > 1 && !a.oferta_entrada) falta('propuesta', 'oferta_entrada', 'Falta elegir la oferta de entrada: la que se usa cuando nada de la cuenta apunta a otra.');
    if (!a.brief_aprobacion) falta('propuesta', 'brief_aprobacion', 'Falta registrar la aprobación del cliente de lo que dice la campaña (quién, cuándo y por qué medio).');
  }
  if (!a.roles_objetivo?.length) falta('audiencia', 'roles_objetivo', 'Faltan los cargos a los que se escribe.');
  if (tipo.lista) {
    // Al menos una cuenta cargada (campana.cuentas_de_lista la cuenta quien llama; sin el dato, no se exige).
    if (campana.cuentas_de_lista === 0) falta('lista', 'lista', 'Falta cargar la lista de cuentas (Subir Excel o CSV, abajo).');
  } else {
    if (!a.icp) falta('audiencia', 'icp', 'Falta a quién le venden.');
    // Sin su fuente y su detalle, ningún bot sabe de dónde traer las cuentas.
    if (!a.origen_cuentas) falta('fuentes', 'origen_cuentas', 'Falta de dónde salen las cuentas (Apify o HubSpot).');
    if (!a.origen_detalle) falta('fuentes', 'origen_detalle', 'Falta cómo se arman las cuentas en su fuente (HubSpot o Apify).');
  }
  // Los canales (docs/39 §2). Con «LinkedIn y después correo» se puede activar sin buzones: quien
  // pasa a correo espera hasta que haya uno (docs/35 §5.3, regla 6; docs/32 §6.4: LinkedIn sale
  // antes, mientras se calientan las casillas).
  if (!a.canales) falta('ritmo', 'canales', 'Falta elegir por qué canales sale la campaña.');
  else if (['correo', 'juntos'].includes(a.canales) && !(campana.buzones ?? []).length) {
    falta('ritmo', 'buzones', 'Falta elegir al menos un buzón: la campaña sale por correo.');
  }
  if (!campana.cuentas_por_dia) falta('ritmo', 'cuentas_por_dia', 'Faltan las cuentas nuevas por día.');
  // Cada paso de la cadena lo hace un bot (docs/35 §4): quien trae las cuentas, quien busca los
  // contactos, el redactor y quien envía por cada canal.
  if (bots) {
    const faltanBots = faltanEnLaCadena(bots, campana, tipo);
    if (faltanBots.length) {
      falta('fuentes', 'bots_activos', `Faltan bots activos en el cliente (Administración → Operación): ${faltanBots.map((b) => `${b.bot}, que ${b.motivo}`).join('; ')}.`);
    }
  }
  // Un interesado se deriva en copia a quien lo toma (docs/26): sin su nombre y su mail, la respuesta
  // a un positivo no puede salir. Es de cada campaña (el AM de la vertical, del territorio…).
  if (!a.responsable_positivos) falta('respuestas', 'responsable_positivos', 'Falta quién toma a los interesados.');
  if (!a.responsable_email) falta('respuestas', 'responsable_email', 'Falta el mail de quien toma a los interesados.');
  // Sin idioma, los bots escriben en español neutro: una campaña en inglés saldría mal sin que nadie lo note.
  if (!a.idioma) falta('mensajes', 'idioma', 'Falta en qué idioma se escribe.');
  if (a.can_spam && !empresa.direccion_postal) {
    falta('empresa', 'direccion_postal', 'Falta la dirección postal en Empresa: los mails a EE.UU. (CAN-SPAM) la llevan al pie.');
  }
  if (!empresa.nombre_comercial) falta('empresa', 'nombre_comercial', 'Falta el nombre comercial en Empresa.');
  return faltan;
}

// ---------------------------------------------------------------- lo que leen los bots

// Los ajustes con los que trabaja una campaña: los de Empresa con los de la campaña encima.
// Devuelve { valores, origen }: origen dice de dónde salió cada clave ('empresa', 'campana' o 'tipo'
// para el valor por defecto del tipo).
export function ajustesEfectivos(empresa = {}, campana = {}, tipo = 'prospeccion') {
  const e = empresa ?? {};
  const c = campana ?? {};
  const valores = {};
  const origen = {};
  const poner = (k, v, o) => { if (v !== undefined) { valores[k] = v; origen[k] = o; } };

  for (const k of ['nombre_comercial', 'descripcion', 'direccion_postal', 'firma', 'crm_no_contactar']) poner(k, e[k], 'empresa');
  for (const k of ['propuesta', 'prueba_social', 'ofertas', 'oferta_entrada', 'icp', 'roles_objetivo', 'excluir', 'datos_a_investigar',
    'primer_paso', 'guion', 'idioma', 'tono', 'ejemplos_mensajes', 'vocabulario',
    'links_permitidos', 'can_spam', 'positivos', 'objeciones', 'responsable_positivos', 'responsable_email', 'derivacion', 'link_agenda',
    'acepta_mails_del_cliente', 'origen_cuentas', 'origen_detalle', 'apify_tope_dia', 'enriquecimiento']) {
    poner(k, c[k], 'campana');
  }
  for (const k of HEREDABLES) poner(k, c[k] ?? e[k], c[k] !== undefined ? 'campana' : 'empresa');
  if (c.llamado_accion) poner('llamado_accion', c.llamado_accion, 'campana');
  else poner('llamado_accion', (TIPOS[tipo] ?? TIPOS.prospeccion).llamado_accion, 'tipo');

  const orden = new Map([...CAMPOS_EMPRESA, ...CAMPOS_CAMPANA].map((x, i) => [x.clave, i]));
  const claves = Object.keys(valores).sort((a, b) => (orden.get(a) ?? 99) - (orden.get(b) ?? 99));
  return { valores: Object.fromEntries(claves.map((k) => [k, valores[k]])), origen };
}

// ---------------------------------------------------------------- lo que el gateway agrega al mail

// El idioma de lo que agrega el gateway (el pie, la cita de una respuesta, la baja): inglés si el
// «Idioma y trato» de la campaña lo dice; si no, español. El texto del mail lo escribe el bot.
// («Español, de vos en Argentina» es español: «en» suelto sólo cuenta al principio).
export const idiomaCorto = (idioma) => {
  const t = String(idioma ?? '').trim();
  if (/^(es|espa[nñ]ol|castellano)\b/i.test(t)) return 'es';
  return /ingl[eé]s|english|^en(-[a-z]{2})?\b/i.test(t) ? 'en' : 'es';
};

// El pie de un mail de una campaña con CAN-SPAM: la dirección postal (con el nombre legal, la carga
// Biguá) y cómo darse de baja (contestando, que es lo que la memoria del correo reconoce como baja).
// Sólo lleva lo que carga Biguá: va sin pasar por la aprobación de cada mail. null sin CAN-SPAM.
export function pieDelMail(valores = {}) {
  if (!valores.can_spam || !valores.direccion_postal) return null;
  const en = idiomaCorto(valores.idioma) === 'en';
  const quien = valores.direccion_postal.replace(/\s*\n\s*/g, ', ');
  const baja = en
    ? 'If you would rather not hear from us, just reply "unsubscribe" and we will not email you again.'
    : 'Si prefiere no recibir más correos, responda «baja» y no le volveremos a escribir.';
  return { idioma: en ? 'en' : 'es', texto: `${quien}\n${baja}`, asuntoBaja: en ? 'unsubscribe' : 'BAJA' };
}

// ---------------------------------------------------------------- utilidades

export function diferencias(antes, despues) {
  const claves = new Set([...Object.keys(antes ?? {}), ...Object.keys(despues ?? {})]);
  return [...claves].filter((k) => !igual(antes?.[k], despues?.[k]));
}

export const tituloDe = (k) => DEF[k]?.titulo ?? COLUMNAS_CAMPANA.find((c) => c.clave === k)?.titulo ?? k;

// El título de un cambio en una campaña: el de la campaña primero (en el historial, «buzones» son
// los buzones elegidos, no el texto libre de Empresa).
export const tituloCampana = (k) => (k === 'creada' ? 'Creada'
  : COLUMNAS_CAMPANA.find((c) => c.clave === k)?.titulo ?? CAMPOS_CAMPANA.find((c) => c.clave === k)?.titulo ?? tituloDe(k));
