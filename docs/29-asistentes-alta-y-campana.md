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
| Qué es de la empresa y qué de la campaña | Empresa es sólo quién es (nombre, qué hace, firma por defecto, mails deducidos), «No contactar» y con qué criterio se lee en el CRM del cliente a quién no escribirle. Cómo habla (idioma y tono), los casos, las objeciones, las exclusiones y quién toma a los interesados son de cada campaña (migración `024`, `21` §6.2): una campaña en inglés y otra en español, o un AM por vertical o por territorio, no comparten nada de eso. Lo que se repite se copia con **Duplicar** |

## Alta del cliente

Pestaña **Alta** de la ficha del cliente (sólo Biguá). «Nuevo cliente» la abre sola. Mientras no
esté completa, el Resumen muestra «Alta: N de 6 pasos listos».

El alta tenía doce pasos en cinco etapas y pedía de entrada todos los parámetros técnicos. Ahora son
**seis pasos**, sin etapas. Cada uno muestra para qué es, **qué hay que tener a mano** antes de
empezar y sus comprobaciones una por una (listo o falta, y qué falta).

| Paso | Qué se hace | Queda listo cuando | «No aplica» |
|---|---|---|---|
| El cliente | Activar el SDR y decir quién es la empresa | El SDR está activado y tiene nombre comercial y qué hace la empresa (la dirección postal para EE.UU. y la firma por defecto, si van) | |
| Correo | Buzones y dominios | Hay un buzón activo que pasó la prueba, y los dominios de los buzones están verificados y sin errores | Sí |
| LinkedIn | Los perfiles, cada uno con su cuenta de Dripify | La API key está cargada y probada, sin error. Por perfil se carga además cuántas personas por día (`35` §22) | Sí |
| A quién no escribirle | «No contactar», si se aceptan mails deducidos y, si el cliente tiene HubSpot, «A quién no escribirle, según el CRM» (lo carga Biguá; `35` §18) | Se marca hecho | Sí |
| Bots en Grok | Descargar el archivo para Grok, pasárselo a Grok y, en el chat de cada bot, pedirle sus routines por consulta | Se comprueba solo, en cuatro partes: los bots llegan al gateway (OAuth con el usuario bot, `31` §3.1, o un token con `sdr`); cada bot activo leyó sus reglas; cada routine de las reglas publicadas corrió una vez; y cada routine por consulta consultó `eventos_nuevos` (`36`) | |
| Usuario del cliente | Darle acceso al panel a alguien del cliente | Tiene al menos un usuario | Sí |

**Activar el SDR pide dos cosas**: la zona horaria del cliente y quién aprueba los mensajes. Lo demás
arranca con lo recomendado (el equipo `orquestador, senales, redactor, linkedin, correo`, calibración
de 20 mails, canal de reglas estable, operado por Biguá) y se cambia en «Opciones avanzadas», que es
el mismo formulario de Administración → Operación. Para un cliente que ya tiene el SDR, ese
formulario muestra antes de guardar qué cambia para los bots (`38` §5.4); desde Claude es
`sdr_config_editar`, con la misma vista previa.

Los pasos que se comprueban con datos no se pueden marcar listos a mano. El usuario de ASCI del bot
dejó de ser un paso: es una línea del archivo para Grok, junto al conector que lo usa.

### El archivo para Grok

El paso «Bots en Grok» descarga `alta-grok-<cliente>.md` (`GET /admin/api/clients/:client/sdr/kit-grok`,
`gateway/src/sdr/kit_grok.mjs`; desde Claude, `alta_kit_grok`). Se le pasa a Grok con el pedido que
trae adentro, y sirve igual para seguirlo a mano. Sale de los datos del cliente y de sus reglas
publicadas, así que no se desactualiza:

1. Los conectores de la cuenta (SDRBOT, y ASCI, Apify o HubSpot según los bots activos), cada uno con
   quién lo usa y cómo se conecta.
2. Las reglas personalizadas y los ajustes de la cuenta (la sección «Lo que hace el operador» de las
   reglas de alta).
3. Cada bot activo: su id, su nombre en Grok, su rol, sus conectores y su contexto permanente, listo
   para pegar. Las reglas no van ahí: viven en el gateway.
4. El grupo «SDR · bots», con el límite de 6 miembros de Grok.
5. Las routines de horario, con su cron en la zona del cliente, y el mensaje «Hacé el alta» para que
   cada bot cree las suyas con `reglas_alta`.
6. Las routines por consulta (`36`): el mensaje que el operador escribe en el chat de cada bot, y
   cada una con sus argumentos, qué la despierta y su franja.
7. Cómo comprobar que todo anda.

**No trae ninguna clave.** Donde hace falta una (ASCI, Apify, HubSpot), dice
quién la carga y dónde. Cada descarga queda en la auditoría (`admin.sdr.kit_grok`).

El **resumen del alta** junta lo que espera una definición (pasos y campos, con quién lo define) y
lo que falta hacer. Completa el alta, lleva al asistente de la primera campaña en borrador.

## Asistente de campaña

Se abre al crear una campaña y desde el botón **Asistente** de cualquier campaña que no esté
terminada. Lo usan Biguá y el cliente; cada uno edita lo que sus permisos le dejan, como en la
campaña.

| Paso | Secciones de la campaña |
|---|---|
| Objetivo | Tipo, nombre y fechas |
| Para quién | A quién se le escribe, cargos, tipos de empresa y cargos a evitar, y señal. En «Más opciones», qué averiguar de cada cuenta (`40`) |
| Fuentes | De dónde salen las cuentas («Origen de las cuentas»: un actor de Apify o el HubSpot del cliente; obligatorio en una prospección), cómo se arman en esa fuente con los nombres del cliente (obligatorio), las corridas de Apify por día y de dónde salen los contactos. Lo carga Biguá. El origen dice qué bot la alimenta (`senales` desde Apify, `guardian_crm` desde HubSpot): para activarla tienen que estar activos ese bot, `senales`, el `redactor` y quien envía por cada canal de la campaña (`linkedin` si tiene perfil, `correo` si tiene buzones); si falta uno, «Revisar y activar» lo dice y se suma en Administración → Operación |
| Cuentas | En una «Lista del cliente», la lista de cuentas a prospectar (obligatoria); en las demás, las cuentas modelo del ICP (opcional). Se cargan por Excel o CSV (`27`) |
| Qué ofrecemos | Propuesta, la **carnada** (Biguá: el nombre corto con el que se mide esta propuesta, `35` §19) y los casos y datos que se pueden citar, con su fuente. En «Más opciones», el brief (`40`): una ficha por **oferta** cuando la campaña vende más de una cosa, la **oferta de entrada** (obligatoria con más de una) y la **aprobación del cliente** (Biguá; obligatoria con ofertas) |
| Mensaje y llamado a la acción | Idioma (obligatorio para activarla) y tono, los **ejemplos de cómo escribimos** (hasta 12 mensajes reales de quien firma; «Traer de un archivo…» lee en el navegador el export de LinkedIn, un .mbox, .eml o un CSV, `37`), qué se le pide al prospecto, links, en «Más opciones» el **primer paso que se puede ofrecer** (una demo, un assessment), el **guion de la secuencia** y el **vocabulario** (`40`) y, si va a EE.UU., «Envíos a EE.UU. (CAN-SPAM)» (lo marca Biguá; pide la dirección postal de Empresa) |
| Respuestas e interesados | Positivos, objeciones y quién toma a los interesados: nombre, mail (obligatorios para activarla, `26`), otros responsables según el interesado («condición: Nombre <mail>», por ejemplo un AM por país o vertical) y link de agenda |
| Canales y ritmo | Arriba, **los canales y la secuencia, dibujados** (`39` §4): cuatro tarjetas para elegir por dónde sale (sólo correo, sólo LinkedIn, LinkedIn y después correo, o los dos a la vez; hace falta para activarla) y el diagrama de la secuencia, con los días de cada espera editables ahí mismo y «+ Agregar un mail» / «Quitar» (de 1 a 3 mails). En modo operado lo cambia Biguá; en autogestión, el cliente. Después, los buzones (hacen falta si sale por correo, salvo con LinkedIn primero), cuentas por día, el perfil de LinkedIn (Biguá; sin elegir, el principal), la campaña de Dripify (vacía, la por defecto del perfil) y calibración |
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
| `GET /admin/api/clients/:client/asistente/alta` | Los 6 pasos con su estado calculado, sus comprobaciones (`partes`), qué les falta y lo pendiente (sólo Biguá) |
| `GET /admin/api/clients/:client/sdr/kit-grok` | El archivo para Grok: `{ archivo, version, bots, markdown }` (sólo Biguá; pide el SDR activado) |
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
| Canales | Lo que el cliente conecta y ve: buzones con su firma, dominios y el estado de LinkedIn | Los dos |
| Actividad | El monitor y la auditoría | Los dos |
| Alta | El asistente de alta | Biguá |
| ⚙ Administración | Operación (los bots activos del catálogo de `35` §4, cada uno con qué hace; no se puede sacar uno que una campaña activa necesita, ni activar un bot que todavía no tiene reglas), bots y routines (las por consulta y cuándo consultaron), **LinkedIn** (por cada perfil: la API key, la campaña, si invita sin nota y el webhook de Dripify), usuarios y tokens | Biguá |

## Formularios cortos

Las pantallas de Empresa, de la campaña y de cada paso de los asistentes se leen de corrido:

- **Ayuda de cada campo.** Queda a la vista la primera oración de su `ayuda`; el resto se abre con el
  «?» al lado del título (y aparece entero al pasar el mouse). La ayuda se escribe una sola vez, en
  `gateway/src/sdr/ajustes.mjs`: la primera oración tiene que alcanzar para saber qué va en el campo.
- **«Más opciones».** Un campo con `opcional: true` en `ajustes.mjs` (lo que casi nunca se toca o no
  hace falta para activar una campaña: carnada, links, CAN-SPAM, objeciones, derivación, fechas…) va
  plegado al final de su sección, con los títulos a la vista. Se abre solo si alguno ya tiene valor o
  espera una definición. Un campo nuevo que haga falta para activar no lleva `opcional`.
- **La campaña entera** abre sólo la primera sección a la que le falta algo; las demás se leen por el
  resumen de su título.
- En los asistentes, «Lo definimos después» va en el renglón del título de cada campo.

## Desde Claude

El alta también se carga desde Claude, con el MCP del panel (`docs/24` §4.4): `alta_cargar` recibe
las respuestas de la llamada de inicio en una sola ficha y hace lo mismo que este asistente, con las
mismas operaciones; `alta_ver` muestra los 6 pasos como acá y `alta_kit_grok` devuelve el archivo para Grok. Sólo para Biguá.

| Cómo llega cada paso desde Claude | Pasos |
|---|---|
| Con la ficha | El cliente (activar el SDR y quién es), A quién no escribirle (con No contactar y el criterio del CRM; se marca listo con `pasos`), Usuario del cliente. El tono, el idioma, los casos, las objeciones, las exclusiones y quién toma a los interesados van en la `campana` de la ficha |
| No pasa por el chat | Correo (la contraseña de cada buzón; de a uno o con «Importar archivo»; los dominios se verifican después con `dominio_verificar`), LinkedIn (API key), Bots en Grok (se hace en Grok y se comprueba solo; `alta_kit_grok` da el archivo, y las routines por consulta las crea el operador desde el chat de cada bot) |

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
