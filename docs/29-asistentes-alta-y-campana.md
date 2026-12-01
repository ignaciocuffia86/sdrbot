# Asistentes del panel: alta del cliente y armado de campañas

Hay mucho para cargar al dar de alta un cliente, y estaba repartido entre seis pestañas y una guía
(`15`). Si un dato se pide fuera de su contexto, se carga mal o no se carga. Este documento describe
los dos asistentes que ordenan esa carga y dejan pausar lo que todavía no está definido.

## Decisiones

| Tema | Decisión |
|---|---|
| Quién completa el alta | Biguá, junto con el cliente, en la llamada de inicio. El asistente de alta es sólo de Biguá |
| Orden | Primero se configura el cliente (alta); la campaña tiene su propio asistente, que se recorre cada vez que se crea una |
| Pausa | Un paso o un campo puede quedar «esperando una definición», con qué falta y quién lo define. Sin recordatorios por mail: lo pendiente se ve en el panel |
| Dónde se guarda | Cada paso guarda donde ya guardaba el panel (ajustes de Empresa, campaña, buzones, tokens…). El asistente no tiene una copia propia de los datos |
| Qué es de la empresa y qué de la campaña | Empresa es sólo quién es (nombre, qué hace, firma por defecto, mails deducidos) y «No contactar». Cómo habla (idioma y tono), los casos, las objeciones, las exclusiones y quién toma a los interesados son de cada campaña (migración `024`, `21` §6.2): una campaña en inglés y otra en español, o un AM por vertical o por territorio, no comparten nada de eso. Lo que se repite se copia con **Duplicar** |

## Alta del cliente

Pestaña **Alta** de la ficha del cliente (sólo Biguá). «Nuevo cliente» la abre sola. Mientras no
esté completa, el Resumen muestra «Alta: N de 14 pasos listos».

| Etapa | Paso | Queda listo cuando | Se puede marcar «no aplica» |
|---|---|---|---|
| Cuenta | Activar el SDR | El SDR está activado | |
| | Usuario del cliente | Tiene al menos un usuario | Sí |
| La empresa | Quién es | Tiene nombre comercial y qué hace la empresa (y, si van, la dirección postal para EE.UU. y la firma por defecto) | |
| | A quién no escribirle nunca | Se marca hecho: «No contactar» y si se aceptan mails deducidos. La lista dice de dónde viene cada entrada (a mano, archivo, HubSpot, una baja) y cuándo fue la última sincronización desde el CRM (`35` §18) | Sí |
| Correo | Buzones | Hay un buzón activo que pasó la prueba | |
| | Dominios | Los dominios de los buzones están verificados y sin errores | |
| Canales | LinkedIn · Dripify | La API key está cargada y probada, sin error | Sí |
| | WhatsApp | Está activado | Sí |
| | CRM · HubSpot o planilla | La conexión está activa: HubSpot con token o una planilla de Google Sheets verificada (`23` §14) | Sí |
| Bots | Usuario de ASCI | Se marca hecho (se hace fuera del panel) | |
| | Acceso de los bots al gateway | Los bots están conectados por OAuth con el usuario bot del cliente (`31` §3.1), o hay un token vigente con el permiso `sdr` | |
| | Cuenta de Grok Bot | Se comprueba solo: cada bot activo leyó sus reglas en el gateway (`reglas_manual` o una corrida) | |
| | Routines | Se comprueba solo: cada routine de las reglas publicadas corrió una vez (su corrida con su bot y su tarea) | |
| | Despertadores | Están los de los bots activos que los usan: `orquestador` y `seguimiento`, o `orquestador`, `linkedin` y `correo` con el equipo por canal (`35`) | |

Cada paso muestra qué preguntarle al cliente, qué le falta y, debajo, el mismo formulario o la misma
tarjeta que en el resto del panel. Los pasos que se comprueban con datos no se pueden marcar listos
a mano. Los que pasan fuera del panel (ASCI, Grok, routines) traen su lista de `15`.

Los pasos «Casos y objeciones» e «Interesados y derivación» y el tono y el idioma de «Quién es y cómo
habla» salieron del alta en la `024`: se cargan en el asistente de cada campaña («Qué ofrecemos»,
«Mensaje», «Respuestas e interesados»). Las marcas que tenían en el alta se borraron.

El **resumen del alta** junta lo que espera una definición (pasos y campos, con quién lo define) y
lo que falta hacer. Completa el alta, lleva al asistente de la primera campaña en borrador.

## Asistente de campaña

Se abre al crear una campaña y desde el botón **Asistente** de cualquier campaña que no esté
terminada. Lo usan Biguá y el cliente; cada uno edita lo que sus permisos le dejan, como en la
campaña.

| Paso | Secciones de la campaña |
|---|---|
| Objetivo | Tipo, nombre y fechas |
| Para quién | A quién se le escribe, cargos, tipos de empresa y cargos a evitar, y señal |
| Fuentes | De dónde salen las cuentas («Origen de las cuentas»: los avisos de ASCI, el HubSpot del cliente o un actor de Apify), cómo se arman en esa fuente con los nombres del cliente (obligatorio si no es ASCI), las corridas de Apify por día y de dónde salen los contactos. Lo carga Biguá; el `prospector` lo sigue con sus secciones «Cuentas desde HubSpot» y «Cuentas desde Apify». Con bots modulares (`34`), el origen dice qué productor la alimenta: para activarla tienen que estar activos su productor, `contactos_asci` y el `redactor` (o el `prospector` de antes); si falta uno, «Revisar y activar» lo dice y se suma en Administración → Operación |
| Cuentas | En una «Lista del cliente», la lista de cuentas a prospectar (obligatoria); en las demás, las cuentas modelo del ICP (opcional). Se cargan por Excel o CSV (`27`) |
| Qué ofrecemos | Propuesta, la **carnada** (Biguá: el nombre corto con el que se mide esta propuesta, `35` §19) y los casos y datos que se pueden citar, con su fuente |
| Mensaje y llamado a la acción | Idioma (obligatorio para activarla) y tono, qué se le pide al prospecto, links y, si va a EE.UU., «Envíos a EE.UU. (CAN-SPAM)» (lo marca Biguá; pide la dirección postal de Empresa) |
| Respuestas e interesados | Positivos, objeciones y quién toma a los interesados: nombre, mail (obligatorios para activarla, `26`), otros responsables según el interesado («condición: Nombre <mail>», por ejemplo un AM por país o vertical) y link de agenda |
| Canales y ritmo | Buzones, cuentas por día, el perfil de LinkedIn (Biguá; sin elegir, el principal; elegido, la campaña se activa sin buzones y va sólo por LinkedIn), la campaña de Dripify (vacía, la por defecto del perfil) y calibración La **secuencia de canales** (Biguá; `35` §5): juntos, como siempre, o LinkedIn primero, con los días para aceptar la invitación y para responder antes de pasar a correo |
| Revisar y activar | Lo que falta para activarla, lo pendiente y cómo la leen los bots |

Un paso queda listo al guardarlo sin que le falte nada de lo que exige la campaña para activarse. El de cuentas no tiene formulario: queda listo con «Listo, seguir», y en una lista sólo si ya hay cuentas cargadas.

## Pausa

- **Un campo:** «Lo definimos después» debajo de cada campo. Lo cargado hasta ese momento se guarda
  y el campo queda pendiente, con qué falta y quién lo define.
- **Un paso:** «Lo definimos después» en la cabecera del paso.
- «Ya está definido» lo saca de pendientes. Un paso con un campo pendiente figura como «espera una
  definición» aunque lo demás esté.

## Modelo y API

Tabla `mailgw.asistente_paso` (migración `019`): por cliente, ámbito (`alta` o
`campana:<id>`) y paso (o `campo:<clave>`), con el estado (`esperando`, `listo`, `no_aplica`), qué
falta, quién lo define, quién lo marcó y cuándo. Un paso sin fila está por hacer, o listo si los datos
lo dicen. El rol del portal sólo ve y escribe las filas de las campañas de su cliente, nunca el alta.

| Ruta | Qué hace |
|---|---|
| `GET /admin/api/clients/:client/asistente/alta` | Los 14 pasos con su estado calculado, qué les falta y lo pendiente (sólo Biguá) |
| `GET /admin/api/clients/:client/asistente/campana:<id>` | Los pasos y campos pausados de una campaña |
| `PUT /admin/api/clients/:client/asistente/:ambito/:paso` | `{ estado: "esperando" \| "listo" \| "no_aplica" \| null, que, quien }` |

## Pestañas

Cada dato vive en un solo lugar, según quién lo carga y para qué:

| Pestaña | Qué tiene | Quién |
|---|---|---|
| Resumen | Lo que necesita atención (con el avance del alta, para Biguá), los números y el estado de cada canal | Los dos |
| Aprobaciones | Los mensajes que esperan un OK | Los dos |
| Campañas | Cada campaña, su asistente y sus cuentas | Los dos |
| Empresa | Lo común a todas las campañas: quién es, cómo habla, casos, interesados, exclusiones y No contactar | Los dos |
| Canales | Lo que el cliente conecta y ve: buzones con su firma, dominios, CRM y el estado de LinkedIn y WhatsApp | Los dos |
| Actividad | El monitor y la auditoría | Los dos |
| Alta | El asistente de alta | Biguá |
| ⚙ Administración | Operación (los bots activos del catálogo de `34` y `35`, cada uno con qué hace; no se puede sacar uno que una campaña activa necesita, ni mezclar el equipo por etapa con el equipo por canal, ni activar un bot que todavía no tiene reglas), bots y despertadores, **LinkedIn y WhatsApp** (por cada perfil de LinkedIn: la API key, la campaña, si invita sin nota y el webhook de Dripify; las reglas del turno de WhatsApp), usuarios y tokens | Biguá |

## Desde Claude

El alta también se carga desde Claude, con el MCP del panel (`docs/24` §4.4): `alta_cargar` recibe
las respuestas de la llamada de inicio en una sola ficha y hace lo mismo que este asistente, con las
mismas operaciones; `alta_ver` muestra los 14 pasos como acá. Sólo para Biguá.

| Cómo llega cada paso desde Claude | Pasos |
|---|---|
| Con la ficha | Activar el SDR, Usuario del cliente, Quién es, A quién no escribirle nunca (con No contactar), WhatsApp (las reglas del turno). El tono, el idioma, los casos, las objeciones, las exclusiones y quién toma a los interesados van en la `campana` de la ficha |
| Se marca listo a mano | Usuario de ASCI, Cuenta de Grok Bot, Routines |
| No pasa por el chat | Buzones (contraseña; de a uno o con «Importar archivo», la exportación del proveedor en CSV o Excel), Dominios (después de los buzones; después se verifican con `dominio_verificar`), LinkedIn (API key), CRM (token o planilla), Acceso de los bots (el enlace de activación del usuario bot, o el token), Despertadores (clave del webhook) |

Cualquier paso se puede dejar «esperando una definición» o «no aplica», y cualquier campo de Empresa
esperando, como acá. La primera campaña se crea en borrador; después se sigue con su asistente.

El asistente de campaña también se sigue desde Claude (`docs/24` §4.2), para el cliente y para
Biguá: `campana_editar` completa cada paso (Objetivo, Para quién, Qué ofrecemos, Mensaje, Respuestas,
Canales y ritmo), `campana_cuentas_cargar` carga la lista de cuentas pegada en el chat (hasta 500
filas; un archivo más grande, acá), `campana_paso_marcar` deja un paso o un campo esperando, y
`campana_estado` es «Revisar y activar»: dice lo que falta y, si no falta nada, activa con la huella
de la vista previa. Todo con vista previa antes de cambiar.

En un cliente con un bot por canal (`35` §16), la pantalla de la campaña suma la tarjeta
**Mensajes**: lo que escribió el redactor, cuántos hay para aprobar, listos, enviados y descartados, y
los últimos con su texto. Es sólo lectura (un texto se corrige en su aprobación) y desde Claude es
`campana_mensajes_ver`.

## Que no se quede atrás

Cada PR que toque la configuración de un cliente o de una campaña suma lo nuevo al paso que le
corresponde y a lo que hace el MCP del panel (regla en `CLAUDE.md`). `gateway/test/asistentes.test.mjs`
falla si un campo de Empresa, una sección de la campaña o algo que puede faltar para activarla no
está en ningún paso; si un paso del alta no dice cómo llega desde Claude (`ALTA_DESDE_CLAUDE`); o si
un campo de Empresa o de la campaña no está en la ficha de `alta_cargar`; si una operación del panel no
está en una herramienta del MCP ni en `SIN_MCP` con su motivo; o si los pasos de `campana_paso_marcar`
no son los de este asistente.

## Un solo formulario de Empresa

Desde la migración `022` ya no hay formulario de transición: Empresa tiene sólo lo común a todas las
campañas y cada campaña, incluida la «principal», lee lo suyo. Si lo de una campaña llega a Empresa
por otro camino (la CLI, o Biguá volviendo a una versión de antes de la `014`), pasa a la «principal»
con `sdr.migrar_empresa_014`, como en la migración. La columna `sdr.cliente_config.formulario` queda
sin uso y se borra más adelante.
