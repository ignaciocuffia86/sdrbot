# Routines por evento: despertar a cada bot cuando pasa algo

> Estado: construido, 02/12/2026 (migración `036`). Sale del alta de Crombie en Grok y de lo que
> Grok propuso para el archivo de alta (`alta-grok-crombiedev.md`, «2026.12.02-borrador»).
> Decisión: los bots se despiertan por **consulta automática**, no por webhook. Los despertadores
> por webhook se van.

## 1. Lo que había

- Las routines salían de `playbooks/rutinas.json` con un `cron` y un `disparo` (`horario` o
  `horario_y_webhook`). Tres eran `horario_y_webhook`: «aprobaciones» del orquestador y las dos de
  respuestas.
- Un **despertador** por bot (`sdr.despertador`): URL y clave del webhook de su routine, que una
  persona copiaba de la app de Grok al panel, con un horario propio. El reloj (`POST /cron/correo`,
  cada 5 minutos) miraba tres fuentes (correo, respuestas de LinkedIn, aprobaciones) y llamaba al
  webhook del bot que la atiende.
- `registro_pedir` dejaba el pedido en el registro y le pedía al bot que avisara por el grupo.

## 2. Lo que cambió en Grok

Según Grok (sin probar todavía de nuestro lado):

1. Una routine se dispara **por horario o por evento**, no por las dos cosas. Un respaldo por horario
   es otra routine.
2. Por evento hay dos maneras: **webhook** y **consulta automática** (Grok consulta periódicamente
   una herramienta *de solo lectura* del conector y despierta al bot cuando aparece un ítem con un
   id que no vio; al abrir la franja trae como mucho 20).
3. Las dos aceptan una **franja** (`wakeAt`, cron de 5 campos en la zona de la routine).
4. La consulta automática sólo la crea y la prueba el operador desde el chat de ese bot.

Del alta de Crombie, además: Grok tiene **un solo campo de nombre** por bot; las notificaciones que
importan son las del chat del Director; un grupo admite **como mucho 6 miembros**; y Redactor guardó
su routine en la zona del operador (America/Buenos_Aires) en vez de la del cliente.

## 3. Lo que se corrigió del `.md` que armó Grok

| Lo que decía | Problema |
|---|---|
| «Qué cambia…» y «Lo que tiene que cambiar en el gateway» | Notas de trabajo, no pasos para Grok. El archivo generado describe lo que el gateway ya hace. |
| Versión «2026.12.02-borrador» | La versión sale de las reglas publicadas. |
| Marcar como solo lectura `correo_revisar`, `linkedin_revisar`, `mensaje_pendientes`, `registro_pendientes`… | `correo_revisar` y `linkedin_revisar` sincronizan antes de responder (IMAP y Dripify): no son de solo lectura. `mensaje_pendientes` esconde lo que no entra en los topes de hoy. Ninguna devuelve sólo lo que hay que despertar: hace falta una herramienta propia, `eventos_nuevos` (§4.3). |
| «Aprobaciones»: con `registro_pedir_aprobacion` | Las de calibración las crea `mensaje_guardar`. El evento es «hay una aprobación pendiente que decide Biguá», venga de donde venga. |
| «Candidatas»: se activa una campaña **o se carga una lista** | Las cuentas de una «Lista del cliente» ya están en la cola de candidatas y las toma `contactos`, no `candidatas` (`playbooks/senales/candidatas.md`). La carga de una lista despierta a «contactos». |
| «Contactos»: `trabajo_dejar` a candidata | `trabajo_dejar` no pasa nada a «candidata». El evento es «hay candidatas en cola con cupo hoy». |
| Pedidos: el gateway llama al webhook del bot destino | Con consulta automática no hace falta: un pedido es un evento más de la routine del bot destino. |

Se adopta lo demás: el reparto entre horario y evento, las franjas, los respaldos, un solo nombre por
bot, el límite de 6 del grupo, la zona de las routines y las notificaciones del Director.

## 4. Diseño

### 4.1 Las routines en las reglas

`playbooks/rutinas.json` describe cada tarea una vez:

```json
{"bot": "redactor", "nombre": "SDR · textos", "tarea": "diaria", "descripcion": "…",
 "cron": "15 9 * * 1-5", "cron_es": "respaldo",
 "eventos": ["con_contactos", "pedidos"], "franja": "* 8-17 * * 1-5"}
```

- `cron` y/o `eventos`. Con eventos, `franja` (minuto, día del mes y mes en `*`). Con las dos cosas,
  `cron_es`: `principal` (un barrido diario, como «candidatas») o `respaldo`.
- `disparo` desaparece. `cargarPlaybooks` rechaza un evento que no existe o que no le toca a ese bot
  por sus papeles, una franja mal formada, `pedidos` en dos routines del mismo bot y dos routines por
  evento con la misma tarea (`validarRutinas`, `gateway/src/sdr/eventos.mjs`).

En Grok, una tarea con las dos cosas son **dos routines**: la de horario conserva el nombre (así
las que ya existen se actualizan en su lugar) y la de consulta lleva « · evento». `reglas_alta`
devuelve las dos ya separadas, cada una con su `disparo` (`horario` o `consulta`), la zona del
cliente y el prompt; la de consulta, con `herramienta: eventos_nuevos`, sus `argumentos` (bot y
tarea), la franja y qué la despierta. La expansión es una sola función (`rutinasDeGrok`) que usan
`reglas_alta`, el archivo para Grok y el panel. El prompt (`playbooks/rutina.md`) suma `{aviso}`:
qué la despertó, o que es un respaldo y si no hay nada cierra enseguida.

| Bot | Routine | Horario | Eventos | Franja |
|---|---|---|---|---|
| `orquestador` | SDR · plan del día / resumen / memorias | como antes | — | — |
| `orquestador` | SDR · aprobaciones | respaldo `0 12,16 * * 1-5` | `aprobaciones`, `pedidos` | `* 8-18 * * 1-5` |
| `senales` | SDR · candidatas | principal `0 6 * * 1-5` | `campana_activada` | `* 6-17 * * 1-5` |
| `senales` | SDR · contactos | respaldo `30 7 * * 1-5` | `candidatas`, `pedidos` | `* 7-17 * * 1-5` |
| `redactor` | SDR · textos | respaldo `15 9 * * 1-5` | `con_contactos`, `pedidos` | `* 8-17 * * 1-5` |
| `linkedin` | SDR · carga | respaldo `0 10,15 * * 1-5` | `mensajes_linkedin` | `* 9-16 * * 1-5` |
| `linkedin` | SDR · respuestas LinkedIn | respaldo `30 11,16 * * 1-5` | `respuestas_linkedin`, `pedidos` | `* 8-19 * * 1-5` |
| `correo` | SDR · envíos | `45 9,14 * * 1-5` (cupo y horas de envío) | — | — |
| `correo` | SDR · respuestas correo | respaldo `0 10,13,16,19 * * 1-5` | `respuestas_correo`, `pedidos` | `* 8-19 * * 1-5` |
| `guardian_crm` | (las tres) | como antes | — | — |

### 4.2 El catálogo de eventos

`gateway/src/sdr/eventos.mjs` dice qué eventos hay y a qué bot le toca cada uno por sus papeles en
el catálogo (`bots.mjs`), no por su nombre:

| Evento | Ítem (id estable) | Le toca a |
|---|---|---|
| `aprobaciones` | aprobación pendiente que decide Biguá | quien decide (`orquestador`) |
| `pedidos` | pedido pendiente para el bot | el `para_bot` |
| `campana_activada` | campaña que pasó a activa, de un origen que trae ese bot (id + cuándo se activó, últimos 7 días) | quien produce ese origen |
| `candidatas` | cuenta libre en «candidata» de una campaña con cupo hoy (también las de una lista) | quien toma «candidata» |
| `con_contactos` | cuenta libre en «con_contactos» de una campaña con cupo hoy | quien toma «con_contactos» |
| `mensajes_linkedin` | mensaje de LinkedIn «listo» de una campaña activa | quien envía por LinkedIn |
| `respuestas_correo` | correo nuevo | quien atiende el correo |
| `respuestas_linkedin` | respuesta de LinkedIn nueva | quien atiende LinkedIn |

La campaña guarda cuándo se activó (`sdr.campana.activada_at`, con un trigger): una campaña que se
pausa y se reactiva es un evento nuevo.

### 4.3 `eventos_nuevos`

`eventos_nuevos(bot, tarea)` (`gateway/src/sdr/consulta.mjs`) busca la routine por evento de esa
tarea en las reglas del cliente y devuelve en `items`, del más nuevo al más viejo y como mucho 20,
los ítems de sus eventos: `{ id, evento, at, …identificadores }`. Sólo identificadores: nada de lo
que escribió un prospecto ni cómo se llama.

- **No toma, no reserva ni marca nada.** Grok despierta al bot cuando ve un id que no vio; el
  trabajo se toma con las herramientas de cada tarea. Lo que Grok ya vio no lo vuelve a despertar:
  para eso está el horario de respaldo.
- Es la única herramienta del conector de los bots con `readOnlyHint: true` (`gateway/src/mcp.mjs`):
  la marca que pide la consulta automática.
- No va a la auditoría (Grok la consulta seguido). Anota cuándo consultó cada routine en
  `sdr.rutina_consulta`: lo que ve el panel.
- Una tarea sin eventos responde `sin_eventos`; un bot que no está activo, `bot_inactivo`.

### 4.4 Sin despertadores

Se van `sdr.despertador`, `despertar()`, el aviso del reloj, las marcas `avisado_at`/`avisos` del
correo, las respuestas de LinkedIn y las aprobaciones, `PUT /sdr/despertador`, `sdr-despertador` de
la CLI y los webhooks salientes de `src/mail/net.mjs`. El reloj sigue leyendo buzones y barriendo
Dripify; ya no despierta a nadie.

### 4.5 Panel

- **Administración → Bots y routines**: una tabla con las routines por consulta de los bots activos,
  qué las despierta, su franja, cuándo consultaron por última vez y su estado (todavía no consultó,
  consulta, o no consulta: dentro de su franja, hace más de 30 minutos).
- **Resumen** (sólo Biguá): un aviso con las que todavía no consultaron, y uno por cada una que
  dejó de consultar dentro de su franja.
- **Alta → Bots en Grok**: la cuarta parte pasa a ser «Cada routine de consulta consultó».

### 4.6 El archivo para Grok y las reglas del alta

`kit_grok.mjs`: sin notas de trabajo; un solo nombre por bot; el grupo con el límite de 6 (cuántos
lugares quedan); las routines de horario («Hacé el alta», con la zona del cliente); las routines por
consulta, con un apartado por bot: qué lo despierta, sus argumentos y su franja, y el mensaje listo
para pegar en su chat, que nombra sus routines; y la comprobación.

`playbooks/orquestador/alta.md`, `playbooks/comun.md` («Tus routines»): el Director crea sus
routines de horario y les pide a los demás las suyas, con la zona del cliente; las de consulta van
en la lista del operador. Las notificaciones son las del chat del Director; el grupo admite 6.

## 5. Para Crombie

1. Publicar una versión de reglas con esto y pasar el canal (o la versión fija de Crombie) a ella.
2. «Hacé el alta» con el Director: actualiza las routines de horario (las que ya existen conservan
   su nombre) en America/Chicago. Revisar que Redactor no quede en America/Buenos_Aires.
3. En el chat de cada bot, el mensaje de las routines por consulta, y probarlas.
4. En el panel, Administración → Bots y routines: que cada una aparezca consultando.

## 6. Lo que no sabemos todavía

- Cada cuánto consulta Grok, y si mira `readOnlyHint` o algo más para dejar usar una herramienta.
- Si Grok pasa argumentos fijos (`bot`, `tarea`) a la herramienta de una consulta automática. Si no,
  hace falta una herramienta por routine.
- Si lo que llega fuera de la franja despierta una vez por ítem o una vez en total al abrirla.
