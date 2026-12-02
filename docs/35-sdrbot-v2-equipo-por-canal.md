# SDRBot v2: un canal activo por persona y un equipo de bots por canal

Estado: **diseño del 01/12/2026, con las decisiones de §3 confirmadas por Biguá ese día. Entregas 1,
2, 5, 6 y 7 construidas (§15 a §19); el resto, sin construir.** Sale de dos documentos de Biguá del mismo día,
«Integraciones · Grok Bots, SDRBot y plataformas satélite» (a dónde hay que llegar) y «Requerimiento
técnico para acomodar la plataforma al diseño del piloto Crombie» (el delta, cambios G1 a G10), y del
tablero «Crombie · Equipo de Grok Bots». El requerimiento se escribió mirando la base y el playbook
publicado; este documento lo contrasta con el código y dice cómo se construye.

No confundir con `09-arquitectura-v2.md`: aquélla fue la v2 de la arquitectura (Grok orquesta, el
gateway pone las barandas) y sigue valiendo. Ésta es la v2 del producto sobre esa arquitectura.

Falta una fuente: la carpeta `bots/` (un archivo por bot; su parte B es el texto del playbook) no
está en el repo ni vino con los documentos. Sin ella se puede construir todo el gateway; el playbook
(§9) la necesita.

## 1. Qué cambia, en una página

| | Hoy (v1) | v2 |
|---|---|---|
| Canales | Mail y LinkedIn salen juntos; el freno cruzado actúa cuando alguien responde | **Un canal activo por persona.** LinkedIn primero; correo si no acepta en 7 días. Lo decide y lo hace cumplir el gateway |
| Quién escribe y quién manda | El `redactor` escribe y manda en la misma corrida | El `redactor` deja el texto guardado; `linkedin` o `correo` mandan **exactamente** ese texto |
| Equipo | Bots por etapa (`docs/34`): productores, `contactos_asci`, `redactor`, `seguimiento`, `documentador_crm` | Bots por canal: Director, Señales, Guardián CRM, Redactor, LinkedIn, Correo y Vocero |
| Respuesta de LinkedIn | El gateway la lee por la API de Dripify | El webhook avisa; si la API no da el texto, lo lee el bot en la web de Dripify. Nada cuenta sin clasificar |
| No contactar | Lista cargada a mano o por archivo | HubSpot es el origen; el Guardián la sincroniza a diario sin pisar lo manual ni las bajas |
| CRM | El gateway escribe los positivos (`crm.mjs`) | Para este cliente escribe el Guardián por el conector; el gateway sólo le arma la cola |
| Cliente final | No consulta | El Vocero le contesta con un acceso que sólo lee reportes |
| Métricas | Por campaña | Por campaña, carnada, canal, perfil y buzón |

Lo que **no** cambia: el reparto de `09` (los bots ponen el criterio; el gateway guarda estado, reglas
y credenciales), el registro, las aprobaciones, la cola con reserva, el playbook versionado por
canario, y todo lo que hace hoy `bairesqa`.

## 2. Lo que dice el código

Lo que el requerimiento pedía verificar, y lo que apareció y no estaba en él.

| # | Qué | Dónde | Consecuencia |
|---|---|---|---|
| V1 | **El reloj sólo lee los buzones de los clientes con `seguimiento` activo.** Con el equipo nuevo (`correo` en su lugar) no se leería ningún buzón de Crombie | `correo.mjs`, `tick()` | Bloquea la opción B. Se resuelve con el catálogo por capacidades (§4) |
| V2 | Los despertadores están atados al id del bot: `FUENTES` tiene `seguimiento` (correo y LinkedIn juntos) y `orquestador`; el panel valida `bot ∈ {seguimiento, orquestador}` | `correo.mjs`, `servicio.mjs` | G8 no es «permitir dos bots más»: hay que separar la fuente (correo, LinkedIn, aprobaciones) de quién la atiende |
| V3 | El aviso del despertador lleva remitente y asunto de cada correo y el nombre de quien respondió por LinkedIn | `correo.mjs`, `FUENTES.*.item` | Contradice «sólo identificadores y cantidades». Los avisos nuevos van sin eso |
| V4 | **El webhook de Dripify no es idempotente:** cada llamada inserta un `dripify_evento`, un evento y, si es respuesta, una `linkedin_respuesta` (el índice único es por `mensaje_id`, que el webhook no trae) | `dripify.mjs`, `webhook()` | El criterio «un webhook repetido no duplica ni vuelve a despertar» hoy no se cumple |
| V5 | «Frenar» es poner el lead en la lista negra de Dripify; «reanudar» lo saca y llama a `resume`. No hay una pausa aparte | `dripify.mjs`, `frenarEn()`, `reanudar()` | Para el pase a correo la lista negra sirve de pausa. A verificar en la fase 0: que un lead en lista negra que acepta después no reciba el mensaje 1 |
| V6 | El gateway ya completa por la API el texto de una respuesta que llegó sin él | `dripify.mjs`, `revisarUna()` | G3 es un respaldo sobre un camino que existe: primero la API, y lo que quede sin texto lo lee el bot por web |
| V7 | Una baja carga `sdr.supresion` (por mail) y deja a la persona en `baja`. **No entra en `sdr.no_contactar`**, que no tiene origen y cuya clave es `(client_id, valor)` | `store.mjs`, `aplicarEvento()`; migraciones 010 y 019 | G4 necesita un conjunto de orígenes por entrada, no una columna simple. Y quien pide la baja por LinkedIn sin mail en el registro hoy no queda en ninguna lista |
| V8 | El gateway no tiene rampa de calentamiento: el único tope de correo es `daily_send_cap` | `ops.mjs`, `reserveSend` | G9 confirmado, sin desarrollo |
| V9 | Los bots ya pueden entrar con OAuth y un usuario bot, con permisos fijos `read, draft, send, sdr`, sin `manage` | `auth.mjs`, `panel/oauth.mjs`, migración 026 | El `manage` del token `CrombieGrokBot` se resuelve pasando Crombie a «Conectar» y revocando el token. Sin desarrollo |
| V10 | Una llamada sin permiso queda en `mailgw.audit_log` con su código de error | `ops.mjs`, `runOp()` | El criterio de G6 sobre la auditoría ya se cumple |
| V11 | `trabajo_tomar` admite una sola etapa por bot y `faltanEnLaCadena` pide un productor, un bot de contactos y el `redactor` por su id | `bots.mjs`, `trabajo.mjs` | `senales` produce y busca contactos; `guardian_crm` produce, documenta y sincroniza. El catálogo tiene que admitir varios papeles por bot |
| V12 | Pasar una cuenta a `en_contacto` exige que a alguien ya se le haya escrito o tenga una aprobación pedida | `trabajo.mjs`, `controlarPaso()` | Con `con_textos` en el medio cambia quién hace ese paso (§6.2) |
| V13 | El monitor del panel y varios mensajes de error nombran a `prospector` y `seguimiento` | `monitor.mjs`, `correo.mjs`, `dripify.mjs` | El monitor se corrige con V1. Los mensajes de error y el `proximo_paso` («seguimiento: leer la respuesta») quedan para la entrega 3, que toca las respuestas |

## 3. Decisiones

Las del requerimiento (§9 de ese documento) y las que salen de leer el código. **Confirmadas por
Biguá el 01/12/2026.**

| # | Pregunta | Decisión | Por qué |
|---|---|---|---|
| D1 | ¿Equipo por canal (B) o por etapa (A)? | **B, directo.** Plan de respaldo: si el 8/12 la entrega 2 (§11) no está en canario, Crombie sale por LinkedIn con el equipo de hoy más la entrega 3 | Crombie no tiene datos: arrancar con A obliga a migrar el equipo y las reglas en pleno piloto |
| D2 | ¿Dónde vive el Vocero? | En **otra cuenta de Grok Bot**, con una credencial que sólo tiene `reporte` | Lee correo de terceros. En la cuenta de los demás bots compartiría conector y permisos |
| D3 | ¿Qué pasa con quien aceptó y no respondió? | Pasa a correo **7 días después del mensaje 2**, con un ajuste propio (`dias_sin_responder`) | Es el valor propuesto en G1. El mail 1 cuenta que ya están conectados |
| D4 | Zona horaria de `crombiedev` | Dejar `America/Chicago` | Los envíos de las 9:45 caen 10:45 en el Este y 7:45 en el Pacífico |
| D5 | `envio_por_canal`: ¿ajuste aparte o se deduce? | **Se deduce del equipo:** vale cuando el cliente tiene `linkedin` o `correo` activos | Un dato menos que puede quedar incoherente con `bots_activos`. Se aparta del requerimiento, que pedía un ajuste |
| D6 | ¿Quién pasa la cuenta de `con_textos` a `en_contacto`? | **El gateway**, cuando sale el primer mensaje de la cuenta. `linkedin` y `correo` no toman cuentas: trabajan con `mensaje_pendientes` | Dos bots reservando la misma cuenta se pisan; los mensajes son por persona, no por cuenta |
| D7 | ¿Quién elige el buzón de un mail? | **El gateway:** el de menos envíos del día entre los de la campaña para el mail 1, y el mismo para todo el hilo | «Mismo buzón por hilo» deja de depender del criterio del bot |
| D8 | Baja de alguien sin mail en el registro | Entra a «No contactar» con un tipo nuevo, `linkedin` (su URL) | Hoy la protege sólo el estado de su ficha (V7) |
| D9 | Lo que el bot hace en la web de Dripify (contestar, pausar) | En dos pasos, como WhatsApp: el gateway autoriza, el bot ejecuta y confirma el resultado | El patrón existe (`whatsapp_turno`, `whatsapp_resultado`) y deja la traza del intento |
| D10 | Qué permite la API de cada perfil de Dripify | Se guarda **como dato del perfil** (`capacidades`), no en el código | Lo que diga la fase 0 puede cambiar por plan o por perfil sin un despliegue |

Siguen abiertas, con Crombie: los criterios de HubSpot para «No contactar», la base de remarketing,
los remitentes autorizados del Vocero y las campañas iniciales (perfil, carnada y lista de cada una).

## 4. El catálogo de bots, por capacidades

Es el cambio de base y no modifica ningún comportamiento. Hoy el gateway pregunta «¿está
`seguimiento`?»; pasa a preguntar «¿quién atiende el correo en este cliente?».

`CATALOGO` (`gateway/src/sdr/bots.mjs`) suma a cada bot sus papeles:

| Bot | Bot del diseño | Papeles |
|---|---|---|
| `orquestador` | Director | Coordina y registra las aprobaciones |
| `senales` (nuevo) | Señales | Produce cuentas (origen `apify`), y toma `candidata` y deja `con_contactos` |
| `guardian_crm` (nuevo) | Guardián CRM | Produce cuentas (origen `hubspot`), toma la cola `crm` y sincroniza «No contactar» |
| `redactor` | Redactor | Toma `con_contactos`. Deja `con_textos` si otro bot envía, o `en_contacto` si envía él |
| `linkedin` (nuevo) | LinkedIn | Envía y atiende el canal `linkedin` |
| `correo` (nuevo) | Correo | Envía y atiende el canal `mail` |
| `vocero` (nuevo) | Vocero | Reportes |
| `seguimiento` | — | Atiende `mail` y `linkedin` (equipo por etapa) |
| `prospector`, `buscador_avisos`, `scraper_apify`, `segmentador_hubspot`, `contactos_asci`, `documentador_crm`, `whatsapp` | — | Como hoy |

Funciones nuevas: `quienAtiende(bots, canal)`, `quienEnvia(bots, canal)` y `envioPorCanal(bots)`.

Lo que pasa a usarlas: el reloj (V1), los despertadores (V2), el monitor y los mensajes de error
(V13), `trabajo_tomar` (V11) y `faltanEnLaCadena`, que además pide `linkedin` si la campaña tiene
perfil y `correo` si tiene buzones.

Equipos que no se mezclan (`rosterIncoherente`): `seguimiento` con `linkedin` o `correo`;
`prospector` con `senales`, `linkedin` o `correo`; `senales` con `scraper_apify` o `contactos_asci`;
`guardian_crm` con `segmentador_hubspot` o `documentador_crm`.

Un bot entra al catálogo antes que sus reglas: mientras no tenga su carpeta en `playbooks/` lleva la
marca `sinReglas` y el panel no deja activarlo (entrega 4).

Los ids de hoy no se renombran y `bairesqa` no cambia de equipo.

## 5. G1 · La secuencia de canales

### 5.1 Datos

- Campaña (`ajustes.mjs`, bloque «Canales y ritmo»): ~~`secuencia_canales`~~ (desde el 02/12/2026,
  `canales`: `correo`, `linkedin`, `linkedin_luego_correo` o `juntos`, con la secuencia de correo
  configurable y un diagrama en el panel; ver `39`), `dias_sin_aceptar` (7) y `dias_sin_responder`
  (7, D3). Lo que sigue describe `linkedin_luego_correo`.
- `sdr.prospecto`: `canal_activo` (`linkedin`, `mail` o nulo) y `canal_desde`. El buzón del hilo (D7)
  sale de los envíos ya registrados, sin columna propia.

### 5.2 Una sola función decide

`canalQueToca(prospecto, campana)` devuelve el canal por el que se le puede escribir hoy a una
persona, o el motivo por el que no. La consultan `trabajo_tomar`, `mensaje_guardar`, `enviar`,
`dripify_cargar` y `registro_agenda`, así ninguna de las cinco puede opinar distinto.

```
persona nueva ─┬─ con URL de LinkedIn y campaña con perfil ──▶ LINKEDIN
               └─ sin URL, con mail y campaña con buzones ───▶ MAIL

LINKEDIN ─┬─ responde ──────────────────────────────────────▶ sin canal · «respondió»
          ├─ no acepta en dias_sin_aceptar desde la invitación ─┐
          └─ aceptó, mensaje 2 + dias_sin_responder ────────────┤
                                                                ▼
                                                    pausa pedida en Dripify
                                                                │ confirmada (linkedin.pausado)
                                             ┌──────────────────┴──────────────────┐
                                             ▼ con mail                            ▼ sin mail
                                            MAIL                       «sin respuesta», 90 días

MAIL ─┬─ responde ──────────────────────────────────────────▶ sin canal · «respondió»
      └─ mail 3 sin respuesta ──────────────────────────────▶ «sin respuesta», 90 días
```

Con `juntos` la función contesta lo de hoy y nada de esto corre.

### 5.3 Reglas

1. Con `canal_activo = linkedin`, `enviar` rechaza con `canal_linkedin_activo`.
2. El plazo corre desde el evento `linkedin.invitacion`, no desde la carga: Dripify dosifica las
   invitaciones. Si a los `dias_sin_aceptar + 7` días de la carga no llegó ese evento, el plazo se
   cuenta desde la carga y el resumen avisa «invitaciones sin evento», que es síntoma de un webhook
   caído.
3. El pase lo hace el reloj (`tick()`), en tandas chicas. Pide la pausa por la API (hoy, la lista
   negra) o, si el perfil no puede (`capacidades.pausar_api = false`), con un pedido al bot `linkedin`,
   que pausa por web y confirma con `linkedin_pausa_confirmar`. **El correo no se libera hasta que
   exista `linkedin.pausado`.**
4. Liberado, la persona queda con `canal_activo = mail`, `proximo_canal = mail`,
   `proximo_fecha = hoy` y `proximo_paso = "mail 1 con contexto de LinkedIn"`.
5. `trabajo_tomar` y `registro_agenda` le dan al Redactor el `toque_previo`: canal, perfil, fechas
   y textos enviados.
6. **Campaña sin buzones** (diciembre): la persona espera con `proximo_canal = mail` y no llega al
   Redactor hasta que la campaña tenga un buzón activo. Así no se escriben mails con un contexto que
   va a envejecer; cuando entren los buzones, el tope de 15 por buzón dosifica lo acumulado.
7. Con la campaña en pausa el plazo sigue corriendo y el pase se hace al reactivarla. La campaña de
   Dripify se pausa a mano en Dripify: el gateway no la controla.

Herramienta nueva: `linkedin_pausa_confirmar(prospecto_id)`. Errores nuevos: `canal_linkedin_activo`
y `sin_canal` (la persona no tiene por dónde).

## 6. G2 · Mensajes: uno escribe, otro envía

### 6.1 Datos

`sdr.mensaje`: `id`, `client_id`, `campana_id`, `prospecto_id`, `canal` (`mail`, `linkedin`), `paso`
(`mail-1`, `mail-2`, `mail-3`, `linkedin`), `asunto`, `texto`, `linkedin` (`{mensaje1, mensaje2,
nota?}`), `estado` (`borrador`, `para_aprobar`, `listo`, `enviado`, `descartado`), `aprobacion_id`,
`buzon`, `enviado_ref`, `escrito_por`, `corrida`, `version_reglas`, fechas. Un solo mensaje en curso
por persona y paso. La `carnada` se suma en la entrega 7.

Etapa nueva de la cuenta: `con_textos`, entre `con_contactos` y `en_contacto`.

### 6.2 Recorrido

1. El `redactor` toma cuentas de `con_contactos`. Cada persona trae su `canal_que_toca`.
2. `mensaje_guardar` valida lo que hoy valida `dripify_cargar` al final (largos, marcadores sin
   completar, nota en un perfil sin nota) y lo que valida `enviar` (links permitidos), para que el
   error le llegue a quien puede corregirlo. En calibración crea la aprobación `calibracion_mail`
   de siempre y deja `para_aprobar`; fuera de calibración, `listo`.
3. El `redactor` deja la cuenta en `con_textos` (exige al menos un mensaje guardado en la cuenta).
4. Al decidirse la aprobación (`aprobar()` en `store.mjs`), el mensaje pasa a `listo` con la versión
   corregida si el operador la editó, o a `descartado`.
5. `mensaje_pendientes(canal, campana)` les da a `linkedin` y `correo` los `listo` que entran en el
   tope del día (§10), cada uno con su perfil o su buzón (D7).
6. `dripify_cargar` acepta `mensaje_id` por persona y `enviar` acepta `mensaje_id`: el gateway pone
   destinatario, asunto y texto. Con envío por canal, un paso de secuencia sin `mensaje_id` se
   rechaza.
7. Al salir el primer mensaje de una cuenta, el gateway la pasa a `en_contacto` (D6) y anota el paso
   en `sdr.etapa_paso`.

La idempotencia sale del mensaje, no de la clave que mande el bot: el mismo `mensaje_id` no sale dos
veces aunque cambie la `idempotency_key`.

`responder` no usa `sdr.mensaje`: la respuesta a un positivo sigue con su aprobación
`respuesta_positivo`, como hoy.

Errores nuevos: `mensaje_no_listo` y `no_es_tu_tarea`.

### 6.3 Permisos por bot (G10)

Con envío por canal: `enviar` y `responder` sólo desde quien envía `mail`; `dripify_cargar`,
`dripify_frenar` y las herramientas `linkedin_*` sólo desde quien envía `linkedin`;
`no_contactar_sincronizar` sólo desde `guardian_crm`; `mensaje_guardar` sólo desde `redactor`;
`registro_aprobar` sigue siendo del `orquestador`.

El parámetro `bot` lo declara quien llama: esto ordena el trabajo y no es una barrera. Las barreras
son el permiso de la credencial y los controles de cada herramienta.

## 7. G3 · Respuestas de LinkedIn

**Fase 0, antes de construir:** verificar contra una cuenta real de Dripify y dejar el resultado en
`capacidades` de cada perfil (D10) y en `docs/20`.

| Capacidad | Qué se verifica | Si no |
|---|---|---|
| `campos_api` | La API acepta los campos de mensaje por persona | Carga por CSV desde la web, que hace el operador |
| `conversacion_api` | Devuelve el texto de los mensajes | Lo lee el bot por web |
| `responder_api` | Manda un mensaje en una conversación | El bot contesta por web, autorizado |
| `pausar_api` | La lista negra pausa a la persona, también si acepta después | El bot pausa por web y confirma |
| Webhook | Qué eventos manda, con qué datos, si trae un id de evento y cuándo no dispara el de respuesta | La rutina de respaldo, dos veces al día |

Lo que se construye, cualquiera sea el resultado:

1. **Webhook idempotente (V4).** Dripify no manda un id de evento, así que un repetido se reconoce
   por lo que es: la invitación y la conexión valen una vez por persona y perfil; una respuesta es
   repetida si llega con el mismo cuerpo que una anterior o mientras la anterior espera a que la
   atiendan. Un mensaje nuestro no se filtra: el mensaje 1 y el 2 pueden llegar con el mismo cuerpo.
   El repetido queda guardado en `sdr.dripify_evento`, sin efecto. Si la fase 0 muestra que el cuerpo
   trae un id de evento, se pasa a usarlo.
2. **Aceptación:** actualiza el registro y no despierta a nadie.
3. **Respuesta:** crea la fila en `nuevo` aunque no haya texto, deja a la persona en `respondio` con
   `canal_activo` nulo, y despierta a quien atiende `linkedin`.
4. `linkedin_revisar` intenta completar el texto por la API (V6) y marca `falta_texto: true` en lo
   que quede.
5. `linkedin_texto_guardar(id, texto)` guarda lo que el bot leyó en la web, con `origen = bot_web`.
6. `linkedin_atendido` rechaza un ítem sin texto (`falta_texto_linkedin`).
7. **Clasificación** con valores fijos en `sdr.correo` y `sdr.linkedin_respuesta`: `positivo`,
   `pregunta`, `objecion`, `mas_adelante`, `derivo`, `no_interesa`, `baja`, `fuera_de_oficina`,
   `rebote`, `otro`. La pasan `correo_atendido` y `linkedin_atendido`; `resultado` sigue libre. El
   gateway aplica lo que cada una implica (`baja` registra la baja, `no_interesa` deja en negativo),
   así no depende de que el bot se acuerde. Un positivo se cuenta por su evento `positivo`.
8. Si `responder_api = false`: `linkedin_respuesta_autorizar(prospecto_id, texto, aprobacion_id,
   idempotency_key)` valida la aprobación y «No contactar» como `dripify_responder` y devuelve un
   `envio_id`; `linkedin_respuesta_resultado(envio_id, enviado | fallido)` registra
   `linkedin.mensaje` y usa la aprobación (D9).
9. **Sesión caída:** el resumen avisa cuando hay respuestas sin texto de más de cuatro horas hábiles.
   Es el síntoma, y no pide otra herramienta.

Lo que el bot lee en la web de Dripify es texto de un tercero, como un mail.

## 8. G4 a G8

### 8.1 G4 · «No contactar» desde HubSpot

- `sdr.no_contactar` suma `origenes text[]` (`manual`, `archivo`, `hubspot`, `baja`), `ref_externa`
  y `sincronizado_at`. Lo de hoy se migra como `manual`, o `archivo` si tiene `lote_id`. Es un
  conjunto y no una columna (V7): una entrada manual y de HubSpot a la vez pierde `hubspot` en la
  sincronización y sigue por `manual`.
- Tipo nuevo `linkedin` (D8); `coincidencias()` pasa a comparar también la URL de la persona.
- `no_contactar_sincronizar(origen, items, completa)`, por tandas, la última marca el cierre.
  Devuelve altas, bajas y sin cambios. Con `completa`, lo de ese origen que no vino se quita; si
  quitaría más del 30 %, no aplica las bajas y devuelve `sincronizacion_sospechosa`.
- Una baja (evento `baja`) agrega la entrada con origen `baja`; ninguna sincronización la quita.
  `sdr.supresion` sigue igual.
- `mailgw_app` sigue sin escribir esa tabla (§18): la baja entra por una función acotada y la
  sincronización la escribe el gateway con el rol dueño.
- Lo que entra a la lista frena a las personas ya cargadas en Dripify, como hace hoy la carga por
  archivo (`aplicarNoContactar`).
- Panel: el origen de cada entrada y la fecha de la última sincronización. Con más de 48 horas, el
  resumen avisa y el Director no pide cargas nuevas.

### 8.2 G5 · La cola del CRM

Sin `sdr.crm_conexion` para el cliente, un positivo aprobado no pasa por `crm.mjs`: queda en la cola
`crm` como cualquier novedad (hoy ya entra, por `SQL_CRM`). Cada ítem de `trabajo_tomar("crm")`
suma, por toque, el canal, el perfil de LinkedIn o el buzón, y la clasificación de la respuesta.
`trabajo_dejar` con `documentado` queda como está.

### 8.3 G6 · Vocero

- Permiso nuevo `reporte` en `mailgw.token.scopes`, y un usuario bot de sólo lectura para entrar por
  OAuth con ese único permiso.
- Con él, el MCP lista sólo `reporte_resumen`, `reporte_campana`, `reporte_persona` (sin textos de
  terceros) y `reporte_mensajes`. `opsForScopes` ya filtra las herramientas por permiso.
- Ajuste de cliente `vocero_remitentes`. El bot verifica el remitente contra esa lista; el gateway
  no ve el correo del Vocero.
- Se construye después de confirmar D2 y de probar el disparo por correo entrante en Grok Bot.

### 8.4 G7 · Métricas

- Ajuste de campaña `carnada`. Cada `sdr.mensaje` guarda la carnada con la que se escribió.
- `registro_resumen`, `reporte_*` y el panel abren por campaña, carnada, canal, perfil y buzón:
  cargados, invitaciones, aceptaciones, mensajes, correos, respuestas por clasificación, positivos,
  derivados y reuniones.

### 8.5 G8 · Despertadores

> Reemplazado por `36` (02/12/2026): los bots se despiertan por consulta automática de
> `eventos_nuevos`; ya no hay despertadores por webhook.

`FUENTES` pasa a ser por fuente (`correo`, `linkedin`, `aprobaciones`) y cada una despierta a quien
la atiende en ese cliente (§4): en `bairesqa`, correo y LinkedIn siguen yendo juntos a `seguimiento`;
en Crombie, cada una a su bot. El aviso de los bots nuevos lleva ids y cantidades (V3). `espera_min`,
el reintento con espera creciente y la rutina horaria de respaldo quedan como están. El resumen
avisa cuando un despertador acumula tres fallas.

## 9. Playbook

Versión nueva, primero en `canario` con `biguatest`.

- **Comunes:** `quienes-somos` (el equipo sale de los bots activos), `la-cola-de-trabajo` (con
  `con_textos`), `aprobaciones` (los textos de LinkedIn se aprueban antes de la carga, porque en
  Dripify ya no pasan por el gateway), `reglas-duras-y-errores` (los errores de §5 a §8) y
  `seguridad` (la web de Dripify).
- **Por bot:** carpetas `senales`, `guardian_crm`, `linkedin`, `correo` y `vocero`, con la parte B
  de `bots/`. `senales` y `guardian_crm` parten del texto de los bots que fusionan.
- **`redactor`:** sus secciones de envío y de carga se parten en dos archivos de tarea, uno por
  modo, porque `reglas_manual` no tiene secciones condicionales. Alternativa: que `manual()` filtre
  secciones por una marca. Se decide al escribirlo.
- **`orquestador`:** tarea `quincenal`, y los pedidos que iban a `prospector` van a `senales`.
- **Routines:** las de la tabla §4.3 del requerimiento, en `playbooks/rutinas.json`. `reglas_alta`
  ya filtra por bots activos.

```
candidata ──(senales)──▶ con_contactos ──(redactor)──▶ con_textos ──(gateway, al primer envío)──▶ en_contacto
                                                            │                                        │
                                              mensaje_pendientes ──▶ linkedin · correo               └─ novedades ──(guardian_crm)──▶ documentado
```

## 10. Topes (G9)

| Tope | Quién lo aplica | Valor del piloto |
|---|---|---|
| Correos por buzón por día | Gateway, `daily_send_cap` | 15 |
| Personas cargadas a Dripify por perfil por día | Gateway, ajuste nuevo del perfil (vacío: sin tope) | 30 |
| Invitaciones y mensajes por día | Dripify | 30 y 25 |
| Pedidos a la API de Dripify | Gateway, `dripify_uso` | 50 por minuto, 4.500 por día |
| Cuentas por día y por etapa | Gateway, `cuentas_por_dia` | Por campaña |

## 11. Entregas

Un PR por entrega, con migraciones aditivas y todo lo nuevo apagado por defecto. Cada una lleva su
parte del panel, de los asistentes, de `docs/29` y del MCP del panel, como pide `CLAUDE.md`.

| # | Entrega | G | Formulario, asistentes y MCP del panel |
|---|---|---|---|
| 0 | Verificación de Dripify con una cuenta real; configuración de `crombiedev` (§5 del requerimiento) | G3, G9 | — |
| 1 | Catálogo por capacidades, reloj y despertadores por fuente, webhook idempotente | G8, V1 a V4 | Bots del cliente; despertadores de `linkedin` y `correo`; pasos «Cuenta de Grok Bot», «Routines» y «Despertadores» del alta |
| 2 | `sdr.mensaje`, `con_textos`, `enviar` y `dripify_cargar` con `mensaje_id`, permisos por bot | G2, G10 | Vista de mensajes en la campaña |
| 3 | Respuestas de LinkedIn, clasificación, `capacidades` y tope de carga del perfil | G3, G9 | Canales → LinkedIn |
| 4 | Playbook v2 en canario | §4 del req. | — |
| 5 | Secuencia de canales | G1 | Campaña → Canales y ritmo; paso «Canales» del asistente de campaña |
| 6 | «No contactar» sincronizado | G4 | Empresa → No contactar |
| 7 | Cola del CRM y métricas | G5, G7 | `carnada` en la campaña; Resumen |
| 8 | Vocero | G6 | Administración: `vocero_remitentes` y el acceso de reportes |

**Orden y fechas.** El requerimiento ponía G1 y G4 en la fase 1 y G2 en la 2. Acá G2 va antes:

- El mercado frena del 18/12 al 4/1. Para cargar personas en Dripify antes hacen falta las entregas
  0 a 4.
- G1 no puede actuar antes de enero: las primeras invitaciones saldrían hacia el 11/12, sus 7 días
  vencen dentro del freno y los buzones siguen en calentamiento. La entrega 5 tiene que estar para
  el 5/1.
- G4 depende del acceso a HubSpot, en trámite. Hasta entonces alcanza la lista inicial cargada a
  mano. La entrega 6 se construye en paralelo y se enciende con el acceso.
- Las entregas 7 y 8, en enero.

Punto de control el 8/12 (D1): si la entrega 2 no está en canario, Crombie sale por LinkedIn con el
equipo de hoy y la entrega 3.

## 12. Pruebas

Cada entrega suma sus pruebas en `gateway/test/` y la batería de hoy tiene que pasar sin tocarla:
es la regresión de `bairesqa`.

| Prueba de punta a punta (§6 del requerimiento) | Entrega |
|---|---|
| 1 · Camino feliz por LinkedIn | 1 a 4 |
| 2 · Pase a correo; 3 · Bloqueo de canal | 5 |
| 4 · No contactar desde HubSpot | 6 |
| 5 · Respuesta sin texto; 6 · «No me interesa» | 3 |
| 7 · Duplicados (webhook y `mensaje_id`) | 1 y 2 |
| 8 · Despertador caído | 1 |
| 9 · Positivo por correo; 10 · Baja | 5 y 6 |
| 11 · Vocero | 8 |
| 12 · Regresión de `bairesqa` | Todas |

Con `biguatest` en `canario`, una cuenta de Dripify de prueba y un buzón de prueba.

## 13. Fuera de alcance

Calentamiento de buzones, escritura en HubSpot desde el gateway para este cliente, WhatsApp, y
cambios en ASCI o en el conector de Apify.

## 14. Lo que hace falta para empezar

1. La carpeta `bots/`.
2. Confirmar D1 a D10, o corregirlas.
3. Una cuenta real de Dripify para la fase 0.
4. De Crombie: criterios de HubSpot, base de remarketing, remitentes del Vocero y campañas iniciales.

## 15. Lo construido en la entrega 1

Sin migración y sin cambio de comportamiento para los equipos de hoy.

| Qué | Dónde |
|---|---|
| El catálogo con papeles por bot (`origenes`, `toma`, `envia`, `atiende`, `avisos`) y los cinco bots del equipo por canal, con `sinReglas` | `gateway/src/sdr/bots.mjs` |
| `quienAtiende`, `quienEnvia`, `envioPorCanal`, `fuentesDe`, `rosterIncoherente`; `faltanEnLaCadena` pide además quien envía por cada canal de la campaña | `bots.mjs` |
| El reloj lee los buzones de los clientes con un bot que atiende el correo, sea `seguimiento` o `correo` (V1) | `correo.mjs`, `tick()` |
| Despertadores por fuente: correo, LinkedIn y aprobaciones, cada una al bot que la atiende en el equipo del cliente. El aviso a `linkedin` y `correo` lleva sólo ids y cantidades; el de `seguimiento` y el del `orquestador` no cambian (V2, V3) | `correo.mjs`, `despertar()` |
| Webhook de Dripify idempotente (V4) | `dripify.mjs`, `webhookRepetido()` |
| `trabajo_tomar` admite bots que toman de más de una etapa; un productor se valida por sus orígenes (V11) | `trabajo.mjs`, `store.mjs` |
| Panel: los bots nuevos en Operación (deshabilitados hasta tener reglas), el control de equipos que no se mezclan, una tarjeta de despertador por bot activo que tiene uno, y el monitor por capacidades (V13) | `servicio.mjs`, `monitor.mjs`, `static/app.js` |

El paso de los bots del alta (hoy «Bots en Grok», `29`) ya sacaba los despertadores de los bots con aviso: con el equipo por canal pide el del
`orquestador`, el de `linkedin` y el de `correo`. Los despertadores siguen fuera del MCP del panel
(la clave del webhook es un secreto).

Pruebas: `trabajo.test.mjs` (capacidades, cadenas y equipos), `correo.test.mjs` (el reloj y el aviso
con el equipo por canal) y `dripify.test.mjs` (webhook repetido).

## 16. Lo construido en la entrega 2

Migración `028_mensajes.sql` (la tabla `sdr.mensaje` y la etapa `con_textos`). Nada corre para un
cliente con el equipo por etapa.

| Herramienta | Qué hace |
|---|---|
| `mensaje_guardar` (nueva, `redactor`) | Guarda el texto de un paso (`linkedin`, `mail-1`, `mail-2`, `mail-3`) para una persona. Rechaza ahí mismo lo que antes rechazaba el envío: persona cerrada o con una respuesta sin atender, supresión, «No contactar», marcadores sin completar, nota en un perfil sin nota, links no permitidos. En calibración crea la aprobación y deja `para_aprobar`; si no, `listo`. Un paso tiene un solo mensaje en curso (`mensaje_ya_guardado`) |
| `mensaje_pendientes` (nueva, `linkedin` y `correo`) | Los `listo` de su canal. En correo, cada uno con su buzón: el del hilo, o el de la campaña al que más le queda hoy (D7). `esperan` dice cuántos no entraron y por qué |
| `enviar` con `mensaje_id` | El gateway pone destinatario, asunto, texto y las cabeceras del hilo. La clave de idempotencia sale del mensaje: no sale dos veces aunque el bot mande otra |
| `dripify_cargar` con `mensaje_id` | Carga los textos guardados. Con un bot por canal es la única forma de cargar |
| `trabajo_dejar` | Acepta `con_textos` (exige un mensaje guardado en la cuenta: `sin_textos`). Con un bot por canal, el `redactor` ya no deja en `en_contacto` (`paso_invalido`) |
| `trabajo_colas` | Suma por campaña las cuentas `con_textos` y los mensajes para aprobar y listos, por canal |

Cómo quedó cada punto del diseño:

- **Calibración.** Para decidir si un mensaje nuevo pide aprobación cuentan las usadas y las que
  están en camino, así no se piden más de las que faltan. Un mensaje sin aprobación espera en
  `mensaje_pendientes` hasta que su campaña termina de calibrar.
- **La aprobación es la de siempre** (`calibracion_mail`), una por mensaje: el Director y el panel
  no cambian. Al decidirla, el mensaje queda `listo` con la corrección del operador, o `descartado`.
- **D6.** Cuando sale el primer mensaje de una cuenta, el gateway la pasa a `en_contacto` y anota
  el paso con el bot que envió.
- **Permisos por bot (G10).** Con un bot por canal: `enviar` y `responder` sólo desde `correo`;
  `dripify_*`, `linkedin_revisar` y `linkedin_atendido` sólo desde `linkedin`; `correo_revisar` y
  `correo_atendido` sólo desde `correo`; `mensaje_guardar` sólo desde `redactor`. Un mail nuevo a
  un prospecto sale sólo con `mensaje_id` (`mensaje_requerido`).
- **Panel y MCP del panel.** La campaña muestra sus mensajes (cuántos por estado y los últimos 50
  con su texto); la misma operación es la herramienta `campana_mensajes_ver`. Es sólo lectura: un
  texto se corrige en su aprobación.

Queda para después: `canalQueToca` (entrega 5; hoy `mensaje_guardar` acepta el canal que la persona
tenga), el tope de carga por perfil (entrega 3) y las reglas del `redactor`, `linkedin` y `correo`
(entrega 4).

Pruebas: `gateway/test/mensajes.test.mjs`, de punta a punta con un SMTP de prueba y un Dripify
simulado.

## 17. Lo construido en la entrega 5

Migración `029_secuencia_de_canales.sql` (`canal_activo` y `canal_desde` en la persona) y
`gateway/src/sdr/secuencia.mjs`. Vale para cualquier equipo: en una campaña «juntos», que es el
valor por defecto, nada de esto corre.

| Qué | Cómo quedó |
|---|---|
| Ajustes de campaña | «Secuencia de canales», «Días para aceptar la invitación» y «Días para responder por LinkedIn», en Canales y ritmo. Los carga Biguá; entran solos al asistente de campaña, a la ficha de `alta_cargar` y a lo que leen los bots |
| `canalQueToca` | La consultan `enviar` (con cualquier equipo), `mensaje_guardar`, `dripify_cargar` y lo que ve el redactor en `trabajo_tomar` (`canal_que_toca` por persona) |
| El canal activo | La carga en Dripify lo deja en LinkedIn; el primer mail, en correo; una respuesta, una baja o un positivo lo cierran |
| El plazo | Desde `linkedin.invitacion`. Sin ese evento, desde la carga con 7 días de margen. Si aceptó, desde el segundo `linkedin.mensaje`; sin ese evento, desde la conexión con 14 días de margen |
| El pase | En cada vuelta del reloj: `avanzar()` pide la pausa, `frenarPendientes` la ejecuta en Dripify y `liberar()` pasa a correo a quien ya tiene `linkedin.pausado`. Sin mail, la persona queda «sin respuesta» a 90 días |
| Si la API no pausa | Pasado un día de rechazos, el freno queda marcado (y sigue reintentándose), el gateway le deja un pedido al bot que lleva LinkedIn y éste confirma con `linkedin_pausa_confirmar`. Hasta entonces el correo no se libera |
| Campaña sin buzones | La persona pasa a correo sin fecha y no aparece en `registro_agenda`; cuando la campaña tiene un buzón activo, el reloj la suelta |
| `toque_previo` | En `registro_agenda`, para quien tiene un mail por delante: perfil, fechas de carga, invitación, conexión y pausa, y los textos que recibió |
| Para el Director | `trabajo_colas` suma por campaña cuántos hay en LinkedIn, esperando la pausa, en correo y esperando buzones, y las «invitaciones sin evento» (cargados hace más del plazo sin invitación ni conexión: síntoma de un webhook caído) |

Errores nuevos: `canal_linkedin_activo`, `canal_no_toca` (ya pasó a correo y se le quiere escribir
por LinkedIn), `sin_canal` y `sin_pausa_pedida`.

Dos cosas que cambiaron al construir:

- **Un freno nunca se abandona por un error de Dripify:** sigue pendiente y se reintenta en cada
  vuelta, sea por una baja, por «No contactar» o por el pase a correo. En el pase a correo, si
  Dripify rechaza a esa persona por más de un día, además queda marcado para que el bot la pause por
  la web; lo que confirme primero, la API o el bot, libera el correo.
- **Los reintentos de frenos rotan:** cada vuelta del reloj intenta primero los que nunca se
  intentaron y después los que hace más que no se intentan. Así un perfil roto, o una persona que
  Dripify rechaza, no tapan las bajas nuevas de los demás.
- **El pedido de pausa por web sale por el fallo y no por `capacidades.pausar_api`**, que llega con
  la entrega 3. Cuando esté, el pedido sale de entrada y no después de un día.

Queda para después: que «mensaje 2» se detecte bien depende de lo que mande el webhook de Dripify
(fase 0); y las reglas de los bots (entrega 4).

Pruebas: `gateway/test/secuencia.test.mjs`.

## 18. Lo construido en la entrega 6

Migración `030_no_contactar_origen.sql` y `gateway/src/sdr/no_contactar_sync.mjs`.

| Qué | Cómo quedó |
|---|---|
| Orígenes | Cada entrada de `sdr.no_contactar` tiene un conjunto: `manual`, `archivo`, `hubspot`, `baja`. Lo que ya estaba se migra como `manual`, o `archivo` si entró con un lote |
| `no_contactar_sincronizar` (nueva, `guardian_crm`) | Ítems `dominio`, `email` o `empresa`, con `nombre`, `motivo` y `ref_externa`. Hasta 500 por llamada; más, en tandas (`ultima: false` y el `sincronizacion` que devuelve la primera). Devuelve altas, bajas, sin cambios e inválidas |
| `completa: true` | Al cerrar, lo que venía del CRM y no vino pierde ese origen. Sale de la lista sólo si no le queda otro |
| Protección | Si quitaría más del 30 % de lo que había (con 10 entradas o más), no quita nada, la sincronización queda `sospechosa` y la herramienta responde `sincronizacion_sospechosa`. Las altas sí entran |
| Aceptar las bajas | Un operador de Biguá las mira y las acepta en Empresa → No contactar, o desde Claude con `no_contactar_sincronizacion_aceptar` (con vista previa) |
| Bajas | El evento `baja` agrega la entrada con origen `baja`: por el mail o, sin mail, por la URL de LinkedIn (tipo nuevo `linkedin`). `sdr.supresion` sigue igual |
| Lo que entra | Frena lo que ya estaba en marcha, como una carga a mano: cuentas en investigación excluidas y personas cargadas en Dripify frenadas |
| Panel | La lista muestra el origen de cada entrada, la fecha de la última sincronización y, si quedó sospechosa, el botón para ver y aceptar las bajas. El Resumen avisa si pasaron más de 48 horas o si hay bajas esperando |
| Para el Director | `trabajo_colas` trae `no_contactar` con el estado de la sincronización: atrasada o sospechosa, no se piden cargas nuevas |

**Los bots siguen sin poder cambiar la lista por su cuenta.** El diseño decía darle escritura al
rol de la aplicación; una prueba del repo exige lo contrario y tiene razón. Quedó así: ese rol sólo
lee; la baja entra por `sdr.no_contactar_baja`, que sólo acepta al cliente de la sesión y toma el
valor de la ficha de la persona; y la sincronización la escribe el gateway con el rol dueño,
filtrando por el cliente del pedido.

Lo que cambia para lo que ya estaba:

- **Quitar a mano** saca lo cargado a mano o por archivo. Una entrada que además viene del CRM o de
  una baja sigue en la lista por ese origen, y la respuesta lo dice (`siguen_por_otro_origen`).
- **Agregar a mano** algo que sólo venía del CRM le suma el origen `manual`, para que no se vaya
  cuando el CRM deje de traerlo. No cuenta como nueva: ya frenaba.
- **Una baja ahora se ve en la lista.** Antes quedaba sólo en la supresión.
- **Subir un archivo** con algo que ya estaba le suma el origen `archivo`, igual que agregar a mano.
- **Deshacer una carga de archivo** saca el origen `archivo`. La entrada que además viene del CRM,
  de una baja o de una carga a mano sigue en la lista; antes se borraba la fila entera
  (`sdr.deshacer_lote`, redefinida en la migración 030).
- `noContactar.coincidencias` compara también el perfil de LinkedIn de la persona, en la carga a
  Dripify, al reanudar, en `mensaje_guardar` y en WhatsApp.

No se hizo: restaurar una cuenta que quedó `excluida` cuando su empresa sale de la lista. Hoy
tampoco pasa al quitar una entrada a mano; la cuenta se vuelve a guardar si corresponde.

Queda para la entrega 4: la regla del `guardian_crm` que lee HubSpot y llama a la herramienta, y
la del Director de no pedir cargas con la lista atrasada. Qué listas o propiedades de HubSpot
definen base instalada, pipeline abierto y «No contactar» se acuerda con Crombie.

Pruebas: `gateway/test/no_contactar_sync.test.mjs`.

## 19. Lo construido en la entrega 7

Migración `031_clasificacion_y_carnada.sql` y `gateway/src/sdr/metricas.mjs`.

| Qué | Cómo quedó |
|---|---|
| Clasificación de las respuestas | `correo_atendido` y `linkedin_atendido` aceptan `clasificacion`, con los diez valores de §7. Es opcional: los equipos de hoy siguen igual. Se adelantó de la entrega 3 porque las métricas y la cola del CRM la necesitan y no depende de Dripify |
| Lo que implica | `baja` registra la baja (supresión, «No contactar», freno en Dripify) y `no_interesa` deja a la persona en negativo. `positivo` no cuenta nada: el positivo lo cuenta su evento |
| Sin clasificación del bot | Un rebote, una baja o una respuesta automática que ya detectó el gateway quedan clasificados como lo que son al atenderlos |
| Carnada | Ajuste de campaña, en «Qué ofrecemos», que carga Biguá. Cada mensaje guardado lleva la carnada de su campaña al escribirse |
| Métricas | `registro_resumen` suma `desglose`: el total y lo mismo por campaña, carnada, canal, perfil de LinkedIn y buzón. Indicadores: cargados, invitaciones, aceptaciones, mensajes, correos, respuestas (con `respuestas_por_clasificacion`), positivos y derivados |
| Panel y MCP del panel | Tarjeta «Métricas» en el Resumen, con los últimos 30 días; desde Claude, `metricas_ver`, con período y campaña opcionales |
| Cola del CRM (G5) | Cada ítem de `trabajo_tomar("crm")` suma `perfil_linkedin`, `toques` (canal, tipo, fecha, perfil o buzón) y `respuestas` (canal y clasificación), de toda la historia de la persona |

Cómo se atribuye cada número:

- **Perfil:** el del evento; si no lo trae, el perfil por el que se cargó a la persona.
- **Buzón:** el del mail enviado. Una respuesta, un positivo o una derivación van al buzón del hilo
  de esa persona.
- **Dos campañas con la misma carnada se suman.** Una campaña sin carnada figura como «sin carnada».
- **Una respuesta nuestra dentro de un hilo no cuenta como correo de la secuencia.**
- **Una respuesta sin clasificar** figura como `sin_clasificar`.

No está, a propósito:

- **Reuniones.** El SDR no las ve: las registra Crombie en su CRM o en la planilla del piloto. Si se
  quiere el número acá, hace falta decidir quién lo carga y dónde.
- **Clasificación obligatoria.** Con un bot por canal debería exigirse; hoy es opcional para no
  romper a `seguimiento`. Se cierra con las reglas (entrega 4).

Sobre G5: sin conexión de CRM en el gateway, un positivo aprobado ya entraba a la cola `crm` como
cualquier novedad; no hizo falta cambiarlo.

Pruebas: `gateway/test/metricas.test.mjs`.

## 20. Sin legacy: sólo el diseño v2

Decidido por Biguá el 01/12/2026: nada de lo que había estuvo productivo (BairesQA incluida), todo
es parte del esqueleto. No se mantiene compatibilidad con equipos, clientes ni caminos anteriores.
Esto reemplaza la regla del requerimiento («no rompas a los clientes que ya corren») y lo que este
documento dice de «el equipo por etapa», «`bairesqa` no cambia» y «apagado por defecto».

En producción quedó un solo tenant, `crombiedev`; se borraron `0waste`, `bairesqa` y `biguatest`.

Qué se va del código:

| Qué | Estado |
|---|---|
| WhatsApp: el turno, el bot, su panel, su herramienta del MCP y sus reglas. El teléfono de una persona queda como dato de contacto | **Hecho** (migración `032`) |
| La carga propia del gateway al CRM (HubSpot y Google Sheets), su cola, su panel, las herramientas `crm_cargar` y `crm_cargas`, las aprobaciones `crm_mapeo` y `crm_cambio`, el evento `crm.cargado` y el estado `en_crm`. Escribe el Guardián por el conector; queda la cola `crm` que lo alimenta | **Hecho** (migración `033`) |
| El equipo por etapa (`prospector`, `buscador_avisos`, `scraper_apify`, `segmentador_hubspot`, `contactos_asci`, `seguimiento`, `documentador_crm`), sus reglas y los caminos dobles que lo sostenían: enviar sin mensaje guardado, cargar a Dripify con los textos sueltos, pedir a mano la aprobación de calibración, dejar la cuenta `en_contacto` con `trabajo_dejar`, el despertador de `seguimiento`, el control de «equipos que no se mezclan» | **Hecho** (migración `034`) |
| Tipos de campaña que el piloto no usa (evento, reactivación), las cuentas desde avisos de ASCI y sus ajustes («Señal en los avisos», «Antigüedad máxima del aviso»). Una prospección necesita su origen (Apify o HubSpot) y su detalle para activarse | **Hecho** (migración `034`) |
| La compatibilidad con los ajustes de antes de las campañas: las claves viejas de Empresa, las funciones `sdr.migrar_empresa_014` y `sdr.migrar_empresa_024` y las reglas «que no conocen las campañas». En Empresa entra sólo lo de Empresa: la CLI rechaza lo demás | **Hecho** (migración `034`) |

Qué se queda, por decisión explícita: las dos secuencias de canales («juntos» y «LinkedIn primero»).

## 21. Lo construido en la entrega 4: las reglas del equipo

Las reglas publicadas (`playbooks/`) son las del equipo por canal y nada más. Salen de las fichas de
cada bot que escribió Biguá, guardadas tal cual en `docs/bots/` (la parte A de cada ficha es el alta
en Grok Bot: rol, contexto permanente, conectores y lo que hace el operador).

| Bot | Tareas | Routines |
|---|---|---|
| `orquestador` (Director) | `diaria`, `aprobaciones`, `resumen`, `memorias`, `alta`, `quincenal` (a pedido) | 8:45 · 12:00 y 16:00 (y webhook) · 18:30 · viernes 17:00 |
| `guardian_crm` | `no_contactar`, `segmento`, `crm` | 5:30 · 6:10 · 18:00 |
| `senales` | `candidatas`, `contactos` | 6:00 · 7:30 |
| `redactor` | `diaria` | 9:15 |
| `correo` | `envios`, `respuestas` | 9:45 y 14:45 · 10, 13, 16 y 19 (y webhook) |
| `linkedin` | `carga`, `respuestas` | 10:00 y 15:00 · 11:30 y 16:30 (y webhook) |

Dónde las reglas se apartan de las fichas, y por qué:

- **Lo que es del piloto no va en las reglas**, que son iguales para todos los clientes: el idioma,
  los dos mensajes según el tipo de cuenta, «el chequeo de integración no va en frío» y los cargos a
  buscar se cargan en cada campaña (Idioma y trato, Propuesta, Carnada, Cargos a los que se escribe).
  Las reglas del `redactor` y de `senales` dicen que se lea de ahí.
- **`correo` y `linkedin` no hacen `trabajo_dejar`:** a `en_contacto` la cuenta pasa sola cuando sale
  su primer mensaje (D6).
- **El buzón lo elige el gateway** (D7): `correo` usa el que trae cada mensaje en `mensaje_pendientes`,
  no reparte él.
- **Las respuestas de LinkedIn se leen con `dripify_conversacion`** y se contestan con
  `dripify_responder`. La lectura y la respuesta por la web de Dripify que pedía la ficha no se
  construyeron: la API las cubre (§22). La web de Dripify queda sólo para confirmar una pausa.
- **Las cuentas de una «Lista del cliente» ya están en la cola de candidatas:** `senales` las
  investiga al tomarlas en `contactos`, no las vuelve a guardar en `candidatas`.
- **El criterio de «No contactar» en HubSpot** tiene su campo: «A quién no escribirle, según el CRM»
  (Empresa, lo carga Biguá; paso «A quién no escribirle nunca» del alta). `guardian_crm` lee de ahí
  y no supone listas ni propiedades.
- **El `vocero` no tiene reglas publicadas:** su ficha (`docs/bots/07_vocero.md`) pide el permiso
  `reporte` y las herramientas `reporte_*`, que son la entrega 8. Hasta entonces no se puede activar.

Con las reglas publicadas, `senales`, `guardian_crm`, `linkedin` y `correo` dejaron de estar marcados
«sin reglas» y se pueden activar. Un cliente nuevo nace con `orquestador`, `senales`, `redactor`,
`linkedin` y `correo`; `guardian_crm` se suma cuando tiene HubSpot.

## 22. Lo construido en la entrega 3: LinkedIn sin depender del webhook

**Qué cambió del diseño de §7.** Biguá pasó la especificación de la Open API de Dripify
(`api.dripify.com`, versión 1.0.0). El gateway ya estaba escrito contra esa API, y la especificación
confirma lo que la fase 0 iba a verificar:

| Duda de la fase 0 | Lo que dice la especificación |
|---|---|
| ¿La carga acepta los textos por persona? | Sí: `customFields` por persona, hasta 1.000 caracteres por valor |
| ¿Devuelve el texto de los mensajes? | Sí: `message`, leído en vivo de LinkedIn, de a 20 por página |
| ¿Manda un mensaje en una conversación? | Sí, sólo en una que ya existe; pausa la secuencia de esa persona |
| ¿La lista negra pausa? | Sí: «no se la contacta más desde ninguna campaña». No hay otra pausa |
| Límites | 60 pedidos por minuto y 5.000 por día por clave (el gateway usa 50 y 4.500) |

Por eso **no se construyeron** las capacidades por perfil (D10), `linkedin_texto_guardar` ni
`linkedin_respuesta_autorizar` / `linkedin_respuesta_resultado` (puntos 5 y 8 de §7): eran el respaldo
por si la API no podía. Y se evaluó darle a Grok el servidor MCP de Dripify en lugar del gateway: no
conviene. Usa la misma clave y ofrece lo mismo que la API, pero sin aprobaciones, sin «No contactar»,
sin un canal por vez, sin topes y sin registro; la clave da acceso total a la cuenta y en Grok la
compartirían todos los bots.

**Lo que la especificación mostró que faltaba.** La API no tiene webhooks: si Dripify avisa, es por
su pantalla. Enterarse de una aceptación o de una respuesta no puede depender de eso.

Lo construido (migración `035`):

1. **La barrida de actividad** (`dripify.barrerActividad`, desde el reloj). Cada 30 minutos por perfil,
   el gateway lista las personas de cada campaña de Dripify en uso (`GET /leads?campaignId=`), que
   traen su última acción. Sólo de quien tiene algo nuevo pide el historial (`GET /leads/{id}/activity`)
   y lo compara con el registro:
   - `CONNECT_SENT` → `linkedin.invitacion`, con la fecha de Dripify en `datos.en_dripify`. **El plazo
     para pasar a correo corre desde esa fecha**, no desde que el gateway se enteró (antes, sin el
     aviso, corría desde la carga más un margen).
   - `INVITE_ACCEPTED` / `CONNECTED` → `linkedin.conexion`.
   - `MESSAGE_SENT` → `linkedin.mensaje`: se anotan los que falten respecto de los ya registrados.
   - `MESSAGE_RESPONDED` → se lee la conversación y queda la respuesta con su texto, como cuando
     avisa el webhook.
   - `CONNECT_ERROR` y `MESSAGE_ERROR` → una nota en la historia de la persona y un pedido al
     orquestador con el motivo (falta una variable, el perfil se quedó sin invitaciones, la nota es
     larga…). Que Dripify no mande porque la persona respondió o fue frenada no es una falla.
   Hasta 30 historiales por perfil y por vuelta; si queda gente sin mirar, la próxima vuelta sigue sin
   esperar la media hora. Si Dripify falla, se reintenta en la vuelta siguiente.
2. **Webhook y barrida no se pisan.** El aviso de una invitación o de una conexión que la barrida ya
   anotó queda como repetido; el de un mensaje, si la barrida lo anotó en las últimas dos horas.
3. **Tope de personas cargadas por día y por perfil** (`tope_carga_dia`, en Administración → LinkedIn;
   vacío: sin tope). `mensaje_pendientes` trae sólo las que entran y dice cuántas esperan;
   `dripify_cargar` rechaza las de más con `tope_carga`; `dripify_estado` muestra el uso del día.
4. **Una respuesta sin texto no se cierra.** `linkedin_revisar` marca `falta_texto` y dice el perfil
   que contactó a la persona; `linkedin_atendido` la rechaza con `falta_texto_linkedin`. Si lleva más
   de cuatro horas hábiles así, `registro_agenda` lo muestra en `linkedin_sin_texto` y el Director se
   lo dice al operador.

**Lo que queda de la fase 0.** Una prueba corta antes de salir: cargar a una persona de prueba y ver
que el mensaje le llega con su texto. La especificación no dice si la campaña de Dripify está bien
armada con sus variables; si no lo está, la barrida lo muestra como `LEAD_VARIABLE_MISSING`.

**Fuera de esta entrega:** guardar el mail que LinkedIn comparte al conectar (`Lead.email`), que
serviría para quienes se cargaron sólo con LinkedIn.

**De paso** (hallazgos al adaptar las pruebas): un mensaje ya no queda atado a un buzón que no es de
su campaña (`buzon_fuera_de_campana` antes de fijarlo); el aviso de aprobaciones al webhook del
orquestador ya no lleva el nombre del prospecto; la CLI rechaza un bot que no está en el catálogo.
