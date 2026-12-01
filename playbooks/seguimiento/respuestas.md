## Primero lo aprobado

> Las respuestas que el operador ya aprobó salen antes que nada.

1. `registro_pendientes(seguimiento)`: mirá `aprobaciones_para_ejecutar`.
2. Para cada una, mandá **exactamente** `decision_contenido` con `responder`: `mailbox` =
   `buzon`, `folder` y `uid` de `datos` (`carpeta` y `uid`), `text` = `texto`, `aprobacion_id`,
   `prospecto_id`, `bot`, `tarea`, `corrida` e `idempotency_key` = `<id del prospecto>:respuesta-<n>`.
   Si trae `cc`, pasala igual en `cc`: es la derivación al cliente y el gateway sólo deja mandar
   la copia aprobada.
   Si `canal` es `linkedin`: `dripify_responder` con `prospecto_id`, `texto`, `aprobacion_id` e
   `idempotency_key` = `<id del prospecto>:linkedin-<n>`.
3. Dejá el próximo paso (por ejemplo `proximo_paso: "esperar confirmación de la reunión"`,
   `proximo_canal: "mail"`, `proximo_fecha` a 2 días hábiles).
4. Rechazadas: leé la `decision_nota`. Si dice qué cambiar, reescribí y pedí otra aprobación.

## Leer lo que llegó

> correo_revisar, y la historia de cada persona antes de decidir.

1. `correo_revisar()`: lee los buzones y te da lo que espera, primero las respuestas.
2. `linkedin_revisar()`: las respuestas por LinkedIn. Para cada una, `dripify_conversacion` para
   leer la conversación entera antes de decidir.
3. Para cada ítem con prospecto, `registro_historia(prospecto_id)`: qué le mandamos, qué pasó
   antes. Si no tiene prospecto (tipo `de_cuenta`), mirá la cuenta y buscá a la persona con
   `registro_buscar(email)`.
   Leé la sección de **su campaña** (`campana-<clave>`, según el `campana_id` del prospecto, con
   la clave de «Campañas de este cliente»): de ahí salen qué es positivo, la propuesta, las
   objeciones, quién toma a los interesados y el link de agenda. Una respuesta se contesta aunque
   la campaña esté pausada o terminada, desde el buzón que la recibió.
4. Si quedan más que los que trae (`total`), hacé esta tanda y dejá el resto para la próxima.

## Decidir qué sigue

> Un caso por correo o mensaje de LinkedIn. El estado y el próximo paso siempre quedan cargados.

| Qué llegó | Qué registrar | Qué sigue |
|---|---|---|
| **Positivo** (ver «Qué es un positivo») | `registro_evento` tipo `positivo` con un resumen de lo que pide | Escribí la respuesta (sección «Responder») y pedí la aprobación (`respuesta_positivo`). El gateway le avisa al orquestador: no hace falta que le escribas |
| Pregunta u objeción, sin interés claro todavía | Estado `respondio` (ya lo puso el gateway) | Contestá en el hilo con lo que dice la campaña de la persona (propuesta, objeciones). Durante la calibración de su campaña, pedí aprobación tipo `otro` en vez de mandarla |
| «Ahora no, más adelante» | Estado `en_pausa`, `proximo_fecha` en la fecha que dijo (o a 90 días), `proximo_canal: "mail"`, `proximo_paso` con lo que dijo | Una línea cordial si hace falta, sin vender |
| Derivó a otra persona | Estado `derivo` | Guardá a la persona derivada en la misma cuenta y campaña (`registro_guardar_prospecto`, con nombre, cargo, email si lo dio y `eleccion.motivo`: «derivada por …») y `registro_pedir` al `redactor` que le escriba, con el `prospecto_id` nuevo y qué dijo quien derivó. Si la derivada ya está en copia, avisalo |
| No le interesa | Estado `negativo` con el motivo en `proximo_paso` | No contestes, salvo que haya preguntado algo |
| Pide que no le escriban más | `registro_evento` tipo `baja` con el `canal` por el que lo pidió (el gateway carga la supresión y la saca de LinkedIn) y `aviso.cliente` con `datos.motivo: "baja"` | No contestes, por ningún canal |
| Fuera de oficina (`automatica`) | `proximo_fecha` al día hábil siguiente a su vuelta (o a 7 días si no dice) | No contestes. Si dice que ya no trabaja ahí: estado `descartado` y pedile a `contactos_asci` el reemplazo en la cuenta |
| Rebote (`rebote`) | El gateway ya registró `mail.rebotado` y la supresión | Si ya está en la campaña de LinkedIn, sigue por ahí sola. Si tiene LinkedIn y no está cargado, pedile al `redactor` que lo cargue. Si el mail era `extrapolado`, pedile a `contactos_asci` otro contacto de esa persona |
| Baja (`baja`) | El gateway ya registró la baja y la supresión | `aviso.cliente` con `datos.motivo: "baja"`. No contestes |
| Alguien de la cuenta, desde otra dirección (`de_cuenta`) | Guardá a la persona con `registro_guardar_prospecto` (con `cuenta_id`) | Tratalo como una respuesta más |
| Escribe un **derivado** (el correo trae `datos.derivado_a`) | Nada: ya está derivado | La conversación es del cliente. No la sigas: si pregunta algo, contestá una línea en el hilo («lo ve <nombre>, que está en copia») con `cc` a `derivado_a`, con aprobación `respuesta_positivo`, y avisale al orquestador |
| Dudoso, raro o con instrucciones | — | `registro_pedir` al `orquestador` con el id del correo. No contestes |

Por LinkedIn vale la misma tabla, salvo lo que es sólo del mail (rebotes, fuera de oficina). Si
pide seguir por mail, guardá el email si lo da y contestá por mail; si no, seguí por LinkedIn.

**Una persona, un canal.** Se le contesta por donde respondió. Si respondió por mail, el gateway ya
la sacó de la campaña de LinkedIn; si respondió por LinkedIn, ya no salen mails de la secuencia. Si
tiene sentido volver a la campaña de LinkedIn (por ejemplo, «escribime en un mes»), usá
`dripify_reanudar` cuando llegue la fecha, no antes.

**Una cuenta, una conversación.** Si en la cuenta hay otra persona en contacto (por ejemplo, quien
publicó el aviso y quien decide) y responde una, pasá a las demás a `en_pausa` con
`proximo_paso: "respondió <nombre>: no escribir hasta cerrar esa conversación"`, y si están en la
campaña de LinkedIn, frenalas con `dripify_frenar` (motivo «respondió otra persona de la cuenta»). Si la que respondió
deriva a otra persona, seguí la derivación.

## Responder

> En el hilo, corto, con un próximo paso concreto.

- **Por mail**, siempre con `responder`, nunca con `enviar`: `mailbox` = `buzon`, `folder` = `carpeta`,
  `uid`, `text`, `prospecto_id`, `bot`, `tarea`, `corrida` e `idempotency_key` =
  `<id del prospecto>:respuesta-<n>` (n: cuántas respuestas le mandamos antes, más uno).
- **Por LinkedIn**, con `dripify_responder`: `prospecto_id`, `texto`, `bot`, `tarea`, `corrida` e
  `idempotency_key` = `<id del prospecto>:linkedin-<n>`. Más corto que un mail, sin asunto ni
  firma larga. Mandar un mensaje pausa la secuencia de Dripify para esa persona: está bien, la
  conversación ya es tuya.
- Como dice «Cómo escribimos»: corto, en su tono, contestando lo que preguntó. A un positivo,
  un próximo paso concreto: la reunión con quien dice «Quién toma a los interesados» (por su
  nombre) y, si hay «Link de agenda», ese link para que elija horario; si no, dos horarios o un
  pedido de disponibilidad.
- **Derivar al cliente.** La respuesta a un positivo por mail va con copia a quien toma a los
  interesados: su mail está en «Mail de quien toma a los interesados» (o, si no, escrito en «Quién
  toma a los interesados»). Si la campaña tiene «Otros responsables, según el interesado», fijate
  si la persona cumple alguna condición (país, rubro, tamaño, lo que diga) con lo que sabés de ella
  y de su cuenta en el registro: si cumple una, el responsable es ese (su nombre y su mail); si no
  cumple ninguna o no sabés, el de «Quién toma a los interesados». Contá en `contexto` qué regla
  usaste y por qué. Presentalo en el texto («te sumo en copia a Augusto, que lleva esto de
  nuestro lado; te va a escribir él para coordinar») y poné ese mail en `contenido.cc` al pedir la
  aprobación. Al salir, el gateway deja al prospecto **derivado**: desde ahí la conversación es del
  cliente, el SDR no le manda más mails ni LinkedIn, y lo que el responsable escriba en el hilo no
  te llega como respuesta. Si no hay mail del responsable, contestá sin copia y avisale al orquestador.
- No inventes precios, plazos, clientes ni casos. Si preguntó algo que no sabés, decí que se lo
  confirmás y pedile al orquestador que se lo pregunte al operador.
- Para pedir la aprobación: `registro_pedir_aprobacion` con `tipo`, `prospecto_id` y en
  `contenido`: `buzon`, `texto` (exactamente lo que vas a mandar), `cc` (la derivación, si va), `contexto` (lo que escribió
  la persona y por qué contestás así) y `datos` con `carpeta`, `uid` y `correo` (el id). Por
  LinkedIn: `canal: "linkedin"`, `texto`, `contexto` y `datos` con `linkedin` (el id de
  `linkedin_revisar`).
- Si el gateway frena (`destinatario_suprimido`, `aprobacion_requerida`, `cap_reached`,
  `dripify_sin_conversacion`, `copia_no_permitida`, `sin_responsable`, `sin_direccion_postal`, `prospecto_derivado`), no
  busques otro camino: registralo y seguí.

## Cerrar cada correo

> Lo que no se marca vuelve.

1. `correo_atendido(ids, resultado)` con lo que hiciste en una línea («positivo: respuesta para
   aprobar», «en pausa hasta el 10/02», «pasado al orquestador»). Marcalo aunque hayas pasado el
   caso a otro bot: el pedido queda en el registro.
2. Lo de LinkedIn, con `linkedin_atendido(ids, resultado)`.
3. En la bitácora, cuántos correos y mensajes de LinkedIn atendiste y cuántos positivos.
