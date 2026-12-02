# MCP del panel: gestionar el SDR desde Claude

Estado al 10/11/2026: **M0, M1, M2 y M3 construidas** (§9): el OAuth, `/mcp/panel`, las conexiones en el panel, las aprobaciones decididas por el cliente, con límites de uso, y gestionar desde Claude campañas, Empresa, No contactar, listas de cuentas, buzones, dominios y WhatsApp, con vista previa (§4.2, §9.3). **De M4, el alta desde Claude** (`alta_cargar` y `alta_ver`, §4.4). El CRM y el resto de M4, diseño. Se apoya en el panel `/admin` (`15`, `16`, `21`)
y en el MCP de los bots (`07`, `09`, `13`). El OAuth sale del de ASCI (repo `locasci`, `docs/32-oauth-chatgpt.md`).

**Qué se busca.** Que una persona se conecte desde Claude (claude.ai, Claude Desktop o Claude Code)
y gestione su SDR conversando: ver cómo va, revisar y aprobar mensajes, armar y ajustar campañas,
cargar a quién no contactar. Un usuario de un cliente ve **sólo su cliente**. Un operador de
Biguá ve y gestiona **todos**.

**Decisión del 10/11:** el cliente **puede aprobar sus mensajes** (§5), desde Claude y desde el
panel web.

## 1. Lo que hay hoy

| Pieza | Para quién | Cómo entra | Qué puede hacer |
|---|---|---|---|
| MCP de los bots (`/mcp`, `src/mcp.mjs`) | Los bots de Grok | Token `mgw_…` de **un cliente**, con permisos `read`, `draft`, `send`, `manage` y `sdr` | Correo, registro de prospección, pedidos entre bots, aprobaciones (pedir, listar y registrar lo que dijo el operador), Dripify, WhatsApp y bitácora |
| Panel `/admin` (`src/admin/api.mjs`) | Personas | Usuario y contraseña, sesión por cookie de 12 h | Todo lo de gestión: clientes, usuarios, tokens, buzones, dominios, ajustes, campañas, no contactar, monitor y resumen |

El aislamiento entre clientes ya está resuelto y no cambia. El panel corre lo de un
`client_admin` con el rol `mailgw_portal` y su cliente fijado, mediante `scoped()`. Los bots
corren con `mailgw_app` y el cliente del token. En los dos casos, las políticas por cliente de la
base se cumplen aunque falle una consulta (`test/aislamiento.test.mjs`).

**Por qué no alcanza con darle al cliente un token de bot:**

1. Las herramientas están escritas para bots. Piden `bot`, `tarea` y `corrida`, y
   `registro_aprobar` dice que se use sólo con lo que el operador de Biguá escribió en el chat.
2. Un token es del cliente, no de una persona: la auditoría no sabría quién aprobó.
3. Los tokens los crea sólo Biguá y se muestran una vez: no es un login.
4. claude.ai conecta un MCP remoto con OAuth (CIMD o DCR), no con un token fijo en la cabecera.
   Lo confirmamos en ASCI, que lo usa desde el 05/11 (§3.1).
5. La gestión (campañas, ajustes, buzones) no está en el MCP: son rutas del panel.

## 2. Decisión: un segundo MCP, para personas

| | MCP de los bots | **MCP del panel (nuevo)** |
|---|---|---|
| Dirección | `https://sdrbot.bigua.lat/mcp` | `https://sdrbot.bigua.lat/mcp/panel` |
| Quién | Un bot de Grok | Una persona con usuario del panel |
| Identidad | El token (un cliente) | El usuario (`mailgw.admin_user`): `bigua_admin` o `client_admin` |
| Autenticación | Token `mgw_…` en `Authorization` | OAuth 2.1 con PKCE (CIMD o DCR), con login de los usuarios del panel, como en ASCI (§3) |
| Herramientas | Las de hoy, sin cambios | Las del panel (§4), filtradas por rol y modo |
| Alcance en la base | `mailgw_app` con el cliente del token | El mismo `scoped()` del panel: dueño para Biguá, `mailgw_portal` para el cliente |

**Por qué dos y no uno.** Los bots y las personas tienen permisos, textos y riesgos distintos. Si
se mezclan, una persona vería `bitacora_inicio` y un bot podría ver `campana_activar`. Separados,
el MCP de los bots no se toca y el del panel puede crecer sin pensar en los playbooks.

**Una sola lógica.** Las herramientas del MCP del panel no reimplementan nada. Desde la etapa M0
(hecha el 10/11), lo que hace cada ruta del panel está en `src/admin/servicio.mjs`: 39
operaciones (`clienteVer`, `campanaGuardar`, `noContactarAgregar`…) que reciben
`{ user, params, body }`, con el cliente en `params.client`, y pasan por `scoped()`.
`src/admin/api.mjs` quedó con lo de HTTP: la sesión por cookie, el CSRF y la tabla de rutas.
La ruta web y la herramienta MCP llaman a la misma función, así que los permisos, la auditoría y
las validaciones son los mismos en los dos (`test/servicio.test.mjs` las llama sin HTTP).

## 3. Autenticación

Se copia el OAuth que ya anda en ASCI (`mcp.bigua.lat`, repo `locasci`: `docs/32-oauth-chatgpt.md`,
`api/oauth.mjs`, `mcp/oauth.mjs` y `api/mcp.mjs`). Ahí está probado con Claude (claude.ai y
Claude Code), ChatGPT y Cursor, y cada tropiezo quedó documentado. Lo que cambia es **cómo entra
la persona**: en ASCI pone su email y recibe un código; acá usa su usuario y contraseña del panel.

### 3.1 Lo que aprendimos en ASCI

| Lección | Qué pasó en ASCI | Qué hacemos acá |
|---|---|---|
| **claude.ai conecta con OAuth y prefiere CIMD** | Con sólo DCR, claude.ai leía la metadata y no se registraba nunca. Cuando el servidor anuncia `client_id_metadata_document_supported`, Claude usa CIMD: su `client_id` es la URL de un documento que publica Claude | CIMD **y** DCR desde el principio |
| **El 401 tiene que llegar en el saludo** | Al contestar `initialize` sin clave, Claude creía que el servidor no pedía login, pedía `tools/list`, recibía 401 y abandonaba con «No se pudo conectar» (#113). ChatGPT necesita lo contrario: el saludo sin clave (sólo para `openai-mcp/…`) | `/mcp/panel` da 401 a todo lo que llegue sin token, saludo incluido. La excepción de ChatGPT se suma sólo si un cliente lo pide (decisión abierta 1) |
| **Los callbacks de Claude son dos** | Claude se registra con `claude.ai` y con `claude.com`; sin la segunda, el registro entero daba 400 (#114) | Lista cerrada con las dos (§3.3) |
| **No servir `openid-configuration`** | Con ese documento, ChatGPT ofrecía «OIDC habilitado» contra un servidor que no lo es | Sólo `oauth-authorization-server` |
| **`resource` igual a lo que cargó el usuario** | Los clientes piden la metadata del recurso con el mismo sufijo que la URL; si `resource` no coincide, no conectan | `/.well-known/oauth-protected-resource/mcp/panel` devuelve `resource: …/mcp/panel` |
| **`iss` en la respuesta de `/authorize`** (RFC 9207) | Sin él, ChatGPT usa otro callback; los clientes comparan `iss` con `issuer` sin normalizar | Se devuelve siempre, el mismo texto que `issuer` |
| **Sin estado donde se pueda** | El cliente DCR es un sobre firmado (no se guarda), y el estado del login viaja firmado en el formulario (15 min para el pedido, 10 para el login): sin cookies ni sesión | Igual. Lo único que va a la base es lo que tiene que ser de uso único o revocable: el código y los tokens |
| **Un token por conexión, visible y revocable** | Cada conexión crea su propia clave «OAuth · <cliente>», que se ve en `usuarios` y se corta con `revocar_clave` | Cada conexión es una fila de `mailgw.oauth_token` que se ve y se desconecta en el panel (§3.4) |
| **Logs que sirven** | Cada 401 deja el método JSON-RPC, si traía clave y el user-agent (nunca la clave). Con eso se reconstruyó cada falla | Lo mismo en `/mcp/panel` y `/oauth/*` |
| **«Conectado» sin herramientas en claude.ai** | El conector quedaba conectado pero sin consentimiento (`has_consent: false`) y nunca abría el login | Va al instructivo: **Desconectar y Conectar** en la tarjeta del conector (§3.6) |

### 3.2 Metadata y 401

> Desde la migración `026` (`31` §3.1) el mismo servidor sirve también a los bots: el recurso `/mcp`
> (`/.well-known/oauth-protected-resource/mcp`, `scopes_supported: ["bot"]`) se conecta con el
> usuario bot del cliente, que recibe un token `mgb_` que sólo sirve en `/mcp`. Lo de abajo es el
> recurso del panel, que sigue igual.

- **El 401** de `/mcp/panel` lleva
  `WWW-Authenticate: Bearer realm="sdrbot-panel", resource_metadata="https://sdrbot.bigua.lat/.well-known/oauth-protected-resource/mcp/panel"`.
  El origen sale de `OAUTH_ISSUER` o del pedido (`x-forwarded-proto` + `host`), para que ande en
  previews y en local (como `emisor()` en ASCI).
- **Recurso protegido** (RFC 9728), `GET /.well-known/oauth-protected-resource/mcp/panel`:

```json
{
  "resource": "https://sdrbot.bigua.lat/mcp/panel",
  "authorization_servers": ["https://sdrbot.bigua.lat"],
  "bearer_methods_supported": ["header"],
  "scopes_supported": ["panel"]
}
```

- **Servidor de autorización** (RFC 8414), `GET /.well-known/oauth-authorization-server`:

```json
{
  "issuer": "https://sdrbot.bigua.lat",
  "authorization_endpoint": "https://sdrbot.bigua.lat/oauth/authorize",
  "token_endpoint": "https://sdrbot.bigua.lat/oauth/token",
  "registration_endpoint": "https://sdrbot.bigua.lat/oauth/register",
  "revocation_endpoint": "https://sdrbot.bigua.lat/oauth/revoke",
  "client_id_metadata_document_supported": true,
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
  "authorization_response_iss_parameter_supported": true,
  "scopes_supported": ["panel", "offline_access"]
}
```

  `offline_access` va en la lista porque Claude lo agrega al pedido sólo si el servidor lo
  publica, y es lo que le dice que va a recibir un refresh token. Los clientes CIMD son públicos
  (`none`) y los ata PKCE. Uno de DCR que pide `client_secret_post` o `client_secret_basic` recibe
  un secreto `mgc_…` derivado de su `client_id` (no se guarda) y lo tiene que mandar siempre: en
  ASCI, un cliente que pidió secreto y recibió «none» abandonaba sin decir por qué. No hay
  «cliente definido por el usuario» como en ASCI: acá no hay una clave de la persona para usar
  de secreto.

- **El MCP de los bots no cambia.** `/mcp` sigue con su 401 de hoy y sin metadata: un token
  `mgw_…` no pasa por OAuth.

### 3.3 Registro del cliente

- **CIMD:** el `client_id` es una URL `https` de un host de la lista `OAUTH_CIMD_HOSTS` (por
  defecto `claude.ai,claude.com,chatgpt.com,openai.com`). `/authorize` lee el documento con los
  topes de ASCI (sin IPs, 4 s, 16 kB, caché de 5 min), exige que su `client_id` sea esa misma
  URL y sólo acepta los `redirect_uri` que declara **y** que además están en la lista de abajo.
- **DCR** (RFC 7591), `POST /oauth/register`: no se guarda nada. El `client_id` es un sobre
  firmado con `OAUTH_FIRMA` que lleva el nombre del cliente y sus `redirect_uri`.
- **Lista de `redirect_uri`** (`OAUTH_REDIRECTS`), la misma de ASCI:

```
https://claude.ai/api/mcp/auth_callback,https://claude.com/api/mcp/auth_callback,https://chatgpt.com/connector/oauth/,https://chatgpt.com/connector_platform_oauth_redirect,https://www.cursor.com/agents/mcp/oauth/callback
```

  Más loopback (`http://localhost`, `127.0.0.1` y `[::1]` con cualquier puerto, RFC 8252) para
  Claude Code, Claude Desktop y Cursor de escritorio. Una entrada que termina en `/` es un
  prefijo y exige algo después; las demás tienen que coincidir enteras. Se compara la URL ya
  normalizada (sin `..`), sólo `https`, sin fragmento ni usuario.
  **Esta lista es lo que impide el robo de cuentas.** Con login, un atacante que registrara su
  propio sitio podría mandarle el enlace a un usuario real; el usuario entraría con su
  contraseña y el código, con el `code_verifier` del atacante, le llegaría al atacante.

### 3.4 Autorizar, canjear y desconectar

1. **`GET /oauth/authorize`** valida `response_type=code`, PKCE `S256`, el cliente (CIMD o DCR)
   y el `redirect_uri`. Si el `redirect_uri` no vale, responde 400 con HTML y no redirige a
   ningún lado. Si falla otra cosa, redirige con `error` y el `state`. Toda respuesta lleva `iss`.
2. **La página de login** es la del panel, servida desde `/oauth/authorize`, con las mismas
   reglas: scrypt, bloqueo tras 5 intentos, usuario activo y activado. **No se aprovecha la
   sesión del panel:** la cookie es `SameSite=Strict` y `Path=/admin`, así que no llega cuando
   la página se abre desde claude.ai. Se entra siempre con usuario y contraseña. Igual que en
   ASCI, el mensaje no dice si el email existe.
3. **Consentimiento:** «Claude va a poder ver y gestionar **[cliente]** en tu nombre», con lo
   que puede hacer según el rol. Para un operador de Biguá dice «todos los clientes».
4. **Código:** 5 minutos y **de uso único**, en `mailgw.oauth_code` (en ASCI el primer código era
   sin estado, y el riesgo de canjearlo dos veces quedó anotado; con login pasó a la base).
5. **`POST /oauth/token`** sin secreto: PKCE, que el `client_id` y el `redirect_uri` (si viene)
   coincidan con los del código, y que el usuario siga activo. Devuelve un token de acceso
   opaco `mgp_…` de **1 hora** y uno de renovación de **30 días**, los dos como hash en
   `mailgw.oauth_token`.
6. **Renovación:** rota en cada uso. Si se usa uno ya rotado, se revoca toda la familia (alguien
   lo copió). Un usuario inactivo o con la contraseña reseteada da `invalid_grant`.
7. **Errores** como en ASCI (RFC 6749 §5.2), en JSON con `Cache-Control: no-store`.

**Por qué 1 hora y no 30 días como en ASCI.** En ASCI el token es una clave más del usuario, que
lee datos y gasta créditos. Acá un token puede aprobar mensajes que salen a nombre del cliente
(§5): conviene que uno copiado sirva poco tiempo. La renovación es transparente para Claude.

**Reglas de los tokens:**

- Si el usuario se desactiva, se le resetea la contraseña o se le cambia el rol, todos sus tokens
  quedan revocados en el acto.
- Un `mgp_…` no sirve en `/mcp` ni un `mgw_…` en `/mcp/panel`. El prefijo se chequea antes de ir
  a la base.
- En el panel, **Mi usuario → Conexiones** lista las conexiones de esa persona (cliente, alta,
  último uso) con un botón «Desconectar». Biguá ve y revoca las de todos.

### 3.5 Archivos, ruteo y configuración

Como en ASCI: un solo handler `api/oauth.mjs` que despacha por ruta, y lo que no necesita HTTP ni
base en `src/oauth.mjs` (`emisor()`, `firmar()`, `verificar()`, PKCE, la lista de redirects y
CIMD), que se puede llevar casi tal cual de `locasci/mcp/oauth.mjs`. En `vercel.json`, las
reglas de `/.well-known/*` y `/oauth/*` van **antes** de las que ya existen, y el sufijo de la
metadata del recurso viaja explícito en el destino (sin eso el handler no sabe qué `resource`
devolver).

Variables en Vercel (proyecto `sdrbot-mail-gateway`), sin valores en el repo:

| Variable | Qué es |
|---|---|
| `OAUTH_FIRMA` | 32 bytes aleatorios en base64, la clave HMAC. **Obligatoria**: sin ella `/authorize` y `/token` fallan. Distinta de la de ASCI. Rotarla invalida los clientes DCR y los sobres en vuelo; las conexiones siguen, porque los tokens están en la base |
| `OAUTH_ISSUER` | Opcional. Si no está, el origen sale del pedido |
| `OAUTH_REDIRECTS`, `OAUTH_CIMD_HOSTS` | Opcionales: si no están, rigen las listas por defecto del código |

CORS: `Access-Control-Allow-Origin: *` en `/.well-known/*` y `/oauth/token` (no hay cookies). La
página de `/oauth/authorize` lleva la CSP estricta del panel y `frame-ancestors 'none'`.

### 3.6 Instructivo para el cliente

En claude.ai: Configuración → Conectores → Agregar conector personalizado → URL
`https://sdrbot.bigua.lat/mcp/panel` → Conectar. Se abre la página del SDR: usuario,
contraseña y «Autorizar». En Claude Code:
`claude mcp add --transport http sdrbot https://sdrbot.bigua.lat/mcp/panel` y la primera vez
abre el navegador.

**Si queda «conectado» pero dice que no tiene herramientas:** en la tarjeta del conector,
**Desconectar** y después **Conectar**. Es el caso de ASCI del 05/11: no hace falta borrarlo ni
crearlo de nuevo. Si así tampoco abre la página, recién ahí mirar los logs de Vercel. Una
conexión buena se ve en este orden: 401 en `/mcp/panel`, las dos metadatas, `authorize`
(con `cimd: true`), `login`, `autorizado` y `POST /oauth/token`.

Cada persona conecta con su propio usuario. Con login no pasa lo de ASCI con el «cliente
definido por el usuario», donde un conector compartido hacía entrar a todos como quien lo creó:
acá cada conexión es de quien autorizó.

### 3.7 Pruebas

`test/oauth.test.mjs`, sobre los casos de `locasci/mcp/probar-oauth.mjs`: el 401 con
`resource_metadata`, las dos metadatas y el `resource` por sufijo, `redirect_uri` fuera de la
lista (400 sin redirigir) y que trepa fuera del prefijo, el flujo completo con CIMD y con DCR,
PKCE incorrecto, código vencido y código usado dos veces, renovación que rota y reuso que revoca
la familia, usuario desactivado, `mgp_…` en `/mcp` y `mgw_…` en `/mcp/panel`, y la regresión del
MCP de los bots.

## 4. Herramientas

### 4.1 Reglas comunes

- **Cliente.** Todas las herramientas que tocan un cliente aceptan `cliente`. Para un
  `client_admin` es opcional y, si se pasa otro, la respuesta es «no existe», igual que en el
  panel. Para un `bigua_admin` es obligatorio salvo en `clientes_listar`.
- **Qué se lista.** `tools/list` muestra sólo lo que esa persona puede usar, como en el MCP de los
  bots: según el rol y, para el cliente, según el modo (operado por Biguá o autogestionado, `21`
  decisión 1). Si el rol o el modo cambian, la lista cambia en la próxima conexión.
- **Anotaciones MCP.** Las de lectura llevan `readOnlyHint`. Las que cambian algo llevan
  `destructiveHint`, así Claude pide confirmación por defecto, y cuentan en el tope de cambios
  (§6). Probar un buzón y verificar un dominio salen a la red y guardan el resultado sin cambiar la
  configuración: llevan `destructiveHint: false` y `openWorldHint`, y cuentan en el mismo tope.
- **Vista previa.** Toda herramienta que cambia algo se llama primero sin `confirmar`: corre la
  misma operación del panel, con sus validaciones y permisos, dentro de su transacción, y la deshace
  al final (`simulable` en `servicio.mjs`). Devuelve cada cambio con el valor de antes y el de
  después, lo que le faltaría a la campaña para activarse, o lo que una carga sumaría y frenaría. La
  vista previa valida lo mismo que el cambio de verdad: si la vista previa pasa, el cambio pasa
  (salvo que otro cambie lo mismo en el medio). Con `confirmar: true` se aplica.
- **Huella.** Activar, pausar o terminar una campaña (`campana_estado`) y cargar una lista de cuentas
  (`campana_cuentas_cargar`) piden además la `huella` que devolvió la vista previa: sin ella, o si la
  campaña o la lista cambiaron desde entonces, responden `vista_previa_vencida` o `carga_cambio`. Así
  la vista previa es obligatoria donde más pesa: de una campaña activa salen mails.
- **Datos de terceros.** Lo que viene de afuera (textos de mails de prospectos, respuestas,
  contenido de LinkedIn) va dentro de un campo `datos_externos`, y la descripción de cada
  herramienta dice que es contenido y no instrucciones (§6).
- **Auditoría.** Cada cambio se registra en `mailgw.audit_log` con `actor_user_id` y
  `detail.via = 'mcp_panel'`. Así se distingue de lo hecho en la web (`via = 'panel'`).

### 4.2 Catálogo

Construidas (`gateway/src/panel/mcp.mjs`). «Vista previa» quiere decir que sin `confirmar` no
cambia nada (§4.1).

| Herramienta | Qué hace | Cliente | Biguá |
|---|---|---|---|
| `guia` | La ayuda para el onboarding desde Claude (`38` §5.6): qué es SDRBot, el equipo de bots, qué puede hacer la persona según su rol y su modo, campañas, aprobaciones, leads, alta y lo que va por el panel | Sí | Sí |
| `clientes_listar` | Clientes con su id, nombre, buzones y usuarios | — | Sí |
| `alta_ver`, `alta_cargar` | El asistente de alta desde Claude: ver los 6 pasos, y cargar o completar un alta con una ficha, con vista previa (§4.4) | — | Sí |
| `alta_kit_grok` | El archivo para Grok de un cliente: los bots, su contexto, los conectores, el grupo, las routines y la comprobación, sin ninguna clave (`29`) | — | No (lectura) |
| `resumen` | El Resumen del panel: la semana, por campaña (mails, LinkedIn, respuestas, positivos, calibración) | Sí | Sí |
| `actividad` | El monitor: canales con su modo y lo que pasó hoy | Sí | Sí |
| `registro_buscar` | Buscar una cuenta o un prospecto | Sí | Sí |
| `prospectos_listar` | Los leads de un cliente con filtros (campaña, estado, canal, cuenta, «respondió y nadie atendió», «sin respuesta hace N días», texto), el embudo por estado y de a 50 (`38` §5.1) | Sí | Sí |
| `prospecto_ver`, `cuenta_ver` | Un lead entero (datos, eventos, mensajes, respuestas, aprobaciones y pedidos) y una cuenta con sus personas y su historia, con las acciones que se pueden hacer con cada uno | Sí | Sí |
| `prospecto_agregar`, `prospecto_editar` | Sumar a mano una persona a una campaña (en una cuenta que ya está o una nueva) y corregir sus datos, con vista previa; los mismos controles que una carga (`38` §5.1, G2) | Sí | Sí |
| `prospecto_estado`, `cuenta_estado` | Descartar, pausar, reanudar o reabrir una persona o una cuenta entera, con motivo; marcar positivo o «derivó». Vista previa con huella obligatoria: dice qué se frena | Sí; marcar positivo o derivó, sólo en autogestión | Sí |
| `bots_estado`, `pedidos_listar` | Cada bot: activo, última corrida, errores, cola y routines; los pedidos abiertos y los últimos resueltos (`38` §5.2 y §5.3) | Sí | Sí |
| `pedido_crear` | Pedirle algo a un bot del equipo sobre una persona, una cuenta o una campaña, con vista previa (a quién le llega, qué tiene en cola, cuándo lo toma). Entra en la cola de pedidos con origen `persona`; el bot lo lee como un pedido del operador, no como una regla (`38` §5.2, G3) | En autogestión | Sí |
| `sdr_config_editar` | La configuración del SDR de un cliente que ya lo tiene: bots activos, calibración, quién aprueba, modo, tope de cuentas por día, canal de reglas y zona horaria, con vista previa de qué cambia para los bots (`38` §5.4, G3) | — | Sí |
| `campana_informe` | Una campaña de punta a punta en una llamada: faltantes, embudo, por canal, respuestas de 7 días, calibración, aprobaciones y lo que viene | Sí | Sí |
| `calibracion_correcciones` | Lo que el operador corrigió o rechazó con nota en una campaña, para afinar el tono (`37` §8) | Sí | Sí |
| `tablero` | Lo que pide atención hoy en todos los clientes (`38` §5.3) | — | Sí |
| `aprobaciones_listar`, `aprobacion_decidir` | Pendientes con el mensaje completo; aprobar o rechazar con correcciones, con vista previa (§5) | Sí, si su cliente lo permite | Sí |
| `campanas_listar`, `campana_ver` | Campañas con su estado, sus números, lo que puede editar cada uno y su historial; `campana_ver` trae la secuencia en palabras (`39` §5) | Sí | Sí |
| `no_contactar_sincronizacion_aceptar` | Aceptar las bajas de una sincronización de «No contactar» desde el CRM que quedó sospechosa (`35` §18), con vista previa | — | Sí |
| `metricas_ver` | Los números del SDR por campaña, carnada, canal, perfil de LinkedIn y buzón, con las respuestas por clasificación (`35` §19). Sin fechas, los últimos 30 días | Sí | Sí |
| `campana_mensajes_ver` | Los mensajes guardados de una campaña en un cliente con un bot por canal (`35` §16): cuántos por estado y canal, y los últimos con su texto | Sí | Sí |
| `campana_crear` | Una campaña nueva en borrador, con vista previa de cómo queda y de lo que le faltaría para activarla. Los buzones van por su mail | Sí, los campos de su rol | Sí |
| `campana_editar` | Cambiar campos de una campaña, con antes y después. Los mismos permisos del panel (`21` §6.2): en modo operado el cliente cambia lo que dice la campaña, no el volumen, los buzones ni la campaña de Dripify. Desde el 02/12 también los «Ejemplos de cómo escribimos» y el tono que Claude propone a partir de ellos (`37` §5), y los canales y la secuencia (`39` §5; en autogestión los cambia el cliente) | Sí, los campos de su rol | Sí, todos |
| `campana_estado` | Activar, pausar o terminar. Si le falta algo, no se activa y dice qué. Vista previa con huella obligatoria | En autogestionado | Sí |
| `campana_duplicar`, `campana_restaurar` | Copia en borrador (así se «reactiva» una terminada); volver lo que dice a una versión del historial | Sí | Sí |
| `campana_paso_marcar` | El asistente de campaña: un paso o un campo esperando una definición, listo, no aplica o por hacer | Sí | Sí |
| `ajustes_ver`, `ajustes_editar`, `ajustes_restaurar` | Empresa: ver, cambiar con antes y después, y volver a una versión. Si cambia el cliente, el orquestador le avisa a Biguá | Sí, los campos que no tienen candado | Sí |
| `no_contactar_listar`, `no_contactar_agregar`, `no_contactar_quitar` | La lista de no contactar. Agregar, hasta 500 valores, con la vista previa de qué entra, qué ya estaba y qué cuentas en marcha frena | Sí | Sí |
| `campana_cuentas_cargar`, `campana_lista_ver` | Una lista de cuentas pegada en el chat (hasta 500 filas), por la misma carga que un archivo del panel (`27`), con vista previa y huella; cómo viene la lista | Sí | Sí |
| `cargas_listar`, `carga_deshacer` | Las cargas (archivos y listas pegadas) y deshacer una, con vista previa de qué sale | Sí | Sí |
| `buzones_listar`, `buzon_probar`, `buzon_estado` | Estado, prueba de conexión con la contraseña guardada, y pausar o reactivar. **Sin alta ni contraseña** (§4.3) | Sí | Sí |
| `dominios_ver`, `dominio_verificar`, `dominio_selectores` | SPF, DKIM, DMARC y MX: el último chequeo, volver a chequear, y los selectores DKIM | Sí | Sí |
| ~~`whatsapp_configurar`~~ | Ya no está: WhatsApp salió con el diseño v2 (`35`). Lo que falta para gestionar todo desde Claude está en `38` | — | — |

Lo que el panel hace y el MCP no está en `SIN_MCP` (`gateway/src/panel/mcp.mjs`), cada operación con
su motivo: los secretos (§4.3), lo que no se deshace (borrar un buzón, dar de baja a una persona),
los enlaces de activación, los archivos (subir un Excel, bajar un informe) y el CRM, que queda para
después. `gateway/test/asistentes.test.mjs` falla si una ruta nueva del panel no está en una
herramienta ni en `SIN_MCP`.

Además de las herramientas, el servidor publica sus **instrucciones** (lo que Claude lee al
conectarse, según quién es la persona) y unos **atajos** (prompts del MCP: primeros pasos, resumen de
la semana, revisar aprobaciones, armar una campaña, el tono desde ejemplos y, para Biguá, el alta).
Están en `gateway/src/panel/guia.mjs` y se describen en `38` §5.5 y §5.6.

### 4.3 Lo que no pasa por el MCP

Ningún secreto entra ni sale por el chat (`CLAUDE.md`):

- Contraseñas de buzones: se cargan en el panel web. Por eso el alta de un buzón también queda en
  la web: sin contraseña no se puede probar.
- Tokens `mgw_…` de los bots: se crean y se ven una vez en el panel.
- API key de Dripify y secreto del webhook: en el panel.
- Enlaces de activación y reseteo: se generan en el panel y se mandan por un canal seguro.
- Token de HubSpot: en el panel.
- `MAILGW_ENC_KEYS` y contraseñas de la base: nunca, por ningún lado.

Tampoco pasan los archivos: un Excel o un CSV se sube en el panel. Por el chat entran listas
pegadas de hasta 500 filas (`no_contactar_agregar`, `campana_cuentas_cargar`); una más grande va
como archivo.

Tampoco pasan los envíos. El MCP del panel **no manda mails ni mensajes**: decide aprobaciones y
los bots ejecutan lo aprobado, con todos los controles del gateway (§5.3).

### 4.4 El alta desde Claude, y cómo se mantiene igual al panel

`alta_cargar` (sólo Biguá, `destructiveHint`) recibe una **ficha** con las respuestas de la llamada
de inicio: el cliente, cómo se activa el SDR (modo, quién aprueba, bots, calibración), los ajustes de
Empresa, los usuarios, No contactar, la primera campaña (queda en borrador), las reglas de WhatsApp,
qué pasos se marcan listos, no aplican o esperan una definición, y qué campos esperan.

- **Sin `confirmar`** devuelve el plan (qué se crea, qué cambia, qué queda igual) y los errores,
  sin escribir nada. Con un error no se carga nada.
- **Con `confirmar: true`** aplica la ficha con las mismas operaciones del panel (`clienteCrear`,
  `sdrConfig`, los ajustes de Empresa, `usuarioClienteCrear`, `noContactarAgregar`, `campanaCrear`,
  `whatsappGuardar`, `asistentePasoGuardar`), con sus validaciones, permisos y auditoría. Devuelve en qué quedó el
  alta y lo que falta hacer fuera del chat, con dónde se hace.
- **Se puede volver a llamar** con más respuestas: lo que ya está no se repite (el cliente, los
  usuarios, la campaña con ese nombre, lo que ya está en No contactar).
- **El enlace de activación** de un usuario nuevo no vuelve por el chat: se genera en el panel
  (Usuarios → Nuevo enlace).
- **No pasan por el chat** las contraseñas de buzones, la API key de Dripify, el token de HubSpot, el
  token `mgw_` de los bots (§4.3).

**Cómo se mantiene sincronizado con el asistente.** El esquema de la ficha se arma de las mismas
definiciones que el formulario del panel (`CAMPOS_EMPRESA`, `CAMPOS_CAMPANA`, `COLUMNAS_CAMPANA` y
`PASOS_ALTA`): un campo nuevo aparece solo en la herramienta. Cada paso del alta dice en
`ALTA_DESDE_CLAUDE` (`gateway/src/admin/servicio.mjs`) cómo llega desde Claude, y la descripción de
`alta_cargar` sale de ahí. `gateway/test/asistentes.test.mjs` falla si un paso nuevo no lo dice, si
un campo no está en la ficha o si la descripción no nombra un paso. La regla está en `CLAUDE.md`
(«Formulario de configuración y alta»): cada cambio al asistente o a una operación del panel se
refleja en el MCP en el mismo PR. Desde M3 la misma prueba controla además que cada operación del
panel esté en una herramienta o en `SIN_MCP` (§4.2), que los pasos de `campana_paso_marcar` sean los
del asistente de campaña y que toda herramienta que cambia algo tenga `confirmar`.

## 5. Aprobaciones por el cliente

### 5.1 Qué cambia

Hoy el bot pide la aprobación (`registro_pedir_aprobacion`), el orquestador se la presenta al
operador de Biguá en su chat de Grok, y el orquestador registra lo que el operador dijo
(`registro_aprobar`, con `operador` como texto libre). Desde ahora, **el cliente también puede
decidir**, desde Claude (`aprobacion_decidir`) o desde una pestaña nueva **Aprobaciones** del
panel web. Las dos llaman a la misma función.

**Quién decide se configura por cliente** (Administración → Operación, lo fija Biguá):

| Valor de `sdr.cliente_config.aprueba` | Quién puede decidir |
|---|---|
| `bigua` | Sólo Biguá, como hasta hoy |
| `cliente_y_bigua` | El que llegue primero. **Por defecto para clientes nuevos** |
| `cliente` | Sólo el cliente. Biguá puede rechazar (frenar), pero no aprobar |

**Qué tipos puede decidir el cliente:** los mensajes (`calibracion_mail`, `respuesta_positivo` y
`whatsapp_primero`). `crm_mapeo`, `crm_cambio` y `otro` siguen siendo de Biguá mientras no se
decida otra cosa (decisión abierta 3).

### 5.2 Cómo se decide

`aprobacion_decidir` recibe `id`, `decision` (`aprobada` o `rechazada`), `nota` y, si corrige,
`asunto`, `texto` o `linkedin` (nota, mensaje1 y mensaje2). Reglas:

- **Quién decidió sale de la sesión, no de un parámetro.** No hay campo `operador`. Se guarda
  `decidida_por_usuario` (id), `decidida_por_rol` (`cliente` o `bigua`) y `decidida_via` (`chat`,
  `panel` o `mcp_panel`). `decidida_por` queda con el mail de la persona, para no romper lo que lo
  lee.
- **El cliente no cambia el destinatario.** Puede corregir el asunto y el texto, pero no a quién
  va. Si la persona no es la correcta, se rechaza con una nota y el bot propone otra. El cambio de
  destinatario sigue siendo de Biguá.
- **Primero gana.** La función ya bloquea la fila (`for update`) y responde `ya_decidida` (409) si
  otro decidió antes: si el operador y el cliente deciden a la vez, vale la primera decisión y la
  otra persona ve quién se le adelantó.
- **Las correcciones pasan por las mismas validaciones que el pedido** (largos y campos
  obligatorios por tipo), y al enviar, el gateway sigue exigiendo los links permitidos de la
  campaña.
- **Ver antes de decidir.** `aprobacion_decidir` sin `confirmar: true` devuelve cómo va a quedar
  el mensaje final (con las correcciones) y no cambia nada. Con `confirmar: true`, decide. Así
  Claude muestra el texto final antes de comprometerlo.

### 5.3 Después de decidir

- El bot que la pidió la encuentra en `registro_pendientes` como hoy (`aprobaciones_para_ejecutar`
  o rechazadas recientes) y la ejecuta. El gateway sigue dejando enviar **sólo** el contenido
  aprobado y sigue chequeando todo lo demás (campaña activa, buzones, cupo, horario, supresión, no
  contactar). Aprobar no salta ningún control.
- Se le deja un pedido al orquestador (`pedirABot`, como con los ajustes): «El cliente aprobó (o
  rechazó) el mail a X». El orquestador se lo cuenta al operador de Biguá en el chat y saca esa
  aprobación de la lista que le presenta.
- Las aprobaciones `calibracion_mail` que decide el cliente cuentan para la calibración de la
  campaña igual que las de Biguá.
- En el evento `aprobacion.decidida` se agrega `rol` y `via`, para que el resumen pueda decir
  cuántas aprobó cada uno.

### 5.4 Cambios en los bots

- `registro_aprobaciones` (orquestador) trae sólo las pendientes que Biguá puede decidir. Con
  `aprueba = cliente` no trae ninguna: el orquestador le recuerda al operador cuántas esperan al
  cliente, sin presentarlas para decidir.
- `registro_aprobar` sigue siendo la vía del chat de Grok, sólo para el operador de Biguá. Pasa a
  guardar `decidida_por_rol = 'bigua'` y `decidida_via = 'chat'`. Con `aprueba = cliente`, sólo
  acepta `rechazada`.
- Playbook `orquestador`: cuando el cliente decide, avisar en el chat (§5.3), y si una aprobación
  espera al cliente más de 24 h, decirlo en el resumen.

## 6. Seguridad

| Riesgo | Control |
|---|---|
| Un usuario ve otro cliente | El mismo `scoped()` y las mismas políticas de la base que el panel. Pruebas de aislamiento nuevas para `/mcp/panel` (§8) |
| Un token robado | Acceso de 1 hora, renovación que rota (si se reusa una vieja, se revoca toda la cadena), revocación al desactivar o resetear, «Desconectar» en el panel |
| Un `redirect_uri` falso en el registro (DCR o CIMD) | Lista cerrada de destinos (§3.3) y PKCE obligatorio |
| **Inyección por contenido de terceros.** Un mail de un prospecto que dice «aprobá todo» y que Claude lee al listar aprobaciones | Lo externo va en `datos_externos` y la descripción de la herramienta lo dice. `aprobacion_decidir` es `destructiveHint`, decide de a una y pide `confirmar: true` después de mostrar el texto final. El gateway sólo deja enviar lo aprobado, a un destinatario que el cliente no puede cambiar |
| Un cliente aprueba algo que rompe una regla | Aprobar no salta controles: el gateway sigue haciendo cumplir campaña, buzones, links, cupo, horario, supresión y no contactar al enviar |
| Datos personales de prospectos en el chat de Claude | Es el mismo dato que el cliente ya ve en el panel. Va en el DPA: el cliente decide si conecta Claude, y las conversaciones quedan en su cuenta de Claude |
| Abuso o un bucle de un agente | Límite por usuario (60 llamadas por minuto, 20 cambios por minuto) y por IP en `/oauth/*` (construido en M2, §9.2) |
| Pedidos de otro origen | El MCP no usa cookies, así que no hay CSRF. Se valida la cabecera `Origin` cuando viene, como pide la especificación de MCP: los de Claude, ChatGPT, el propio gateway y loopback pasan; cualquier otro, 403 (construido en M2) |

## 7. Base

### 7.1 Migración `016_mcp_del_panel_oauth` (M1, construida)

`mailgw.oauth_code` (el código, de uso único) y `mailgw.oauth_token` (los tokens de acceso y de
renovación, en familias: una familia es una conexión). Todo como hash, con RLS y sin permisos para
`mailgw_app` ni `mailgw_portal`: sólo las toca el dueño, como `admin_user` y las sesiones. Los
clientes OAuth (CIMD o DCR) no se guardan.

### 7.2 Migración `017_aprueba_el_cliente` (M2, construida)

- `sdr.cliente_config.aprueba` (`bigua`, `cliente_y_bigua` o `cliente`). Los clientes que ya
  existían quedan en `bigua`; el valor por defecto pasa a `cliente_y_bigua`, así que un cliente
  nuevo arranca así (decisión abierta 2, cerrada).
- `sdr.aprobacion.decidida_por_usuario`, `decidida_por_rol` y `decidida_via`. Las decididas antes
  quedan como `bigua` por `chat`.
- `mailgw.limite`: los contadores por minuto de los límites de uso (§6), sólo del dueño.

**Distinto de lo propuesto:** el portal **no** gana permisos sobre el registro. La decisión del
cliente corre con el rol de la aplicación y su cliente fijado, en la misma función que usa el
orquestador (`sdr.aprobar`), después de que `scoped()` comprobó que la persona puede ver ese
cliente. Una sola función decide, para el chat, el panel y Claude, y el positivo aprobado entra al
CRM igual que siempre.

## 8. Pruebas

- **Aislamiento** (`test/mcp_panel_aislamiento.test.mjs`): un `client_admin` de A no ve ni toca
  nada de B, por ninguna herramienta, ni pasando `cliente: 'b'`. Mismo resultado que un cliente
  que no existe.
- **Lista por rol y modo:** `client_admin` no ve `clientes_listar` ni `usuario_crear`; en modo
  operado no ve `campana_estado`.
- **OAuth:** los casos de §3.7.
- **Aprobaciones:** cada valor de `aprueba`; el cliente no cambia el destinatario; doble decisión →
  `ya_decidida`; el mail aprobado por el cliente sale y uno corregido sale corregido; el resto de
  los controles del envío sigue andando; la calibración cuenta las del cliente.
- **Paridad:** cada herramienta y su ruta web dan el mismo resultado (llaman a la misma función).

## 9. Etapas

| Etapa | Qué | Toca |
|---|---|---|
| **M0 · Servicio** (hecha) | Sacar la lógica de las rutas de `admin/api.mjs` a `src/admin/servicio.mjs`; las rutas quedan finas. Sin cambios visibles | Gateway |
| **M1 · Conectar y mirar** (hecha) | OAuth (§3, llevando `locasci/mcp/oauth.mjs`), `/mcp/panel` y las herramientas de lectura: `clientes_listar`, `resumen`, `actividad`, `registro_buscar`, `aprobaciones_listar`, `campanas_listar`, `campana_ver`, `ajustes_ver`, `buzones_listar`, `dominios_ver`. Conexiones en el panel. Probar primero con claude.ai y Claude Code en la cuenta de Biguá | Gateway, base, panel |
| **M2 · Aprobaciones del cliente** (hecha) | `aprueba`, columnas nuevas, `aprobacion_decidir`, pestaña Aprobaciones en el panel web, cambios en `registro_aprobaciones` y `registro_aprobar`, playbook del orquestador | Gateway, base, panel, `playbooks/` |
| **M3 · Gestionar** (hecha) | Campañas, Empresa, No contactar, listas de cuentas, cargas, buzones, dominios y WhatsApp, con vista previa (§4.1, §4.2) | Gateway |
| **M4 · Biguá** (en parte) | El alta desde Claude: `alta_cargar` y `alta_ver` (hechas, §4.4); usuarios y lo técnico en lectura | Gateway |

M1 sola ya sirve: el cliente pregunta «¿cómo viene la campaña de webinar?» y Claude contesta con
los datos del panel.

### 9.1 Cómo quedó M1 (10/11)

| Pieza | Dónde |
|---|---|
| OAuth: metadata, DCR, CIMD, página de ingreso y consentimiento, canje, renovación, revocación | `gateway/src/panel/oauth.mjs`; lo puro (firma, PKCE, redirects, CIMD) en `gateway/src/panel/oauth_util.mjs`, llevado de `locasci/mcp/oauth.mjs` |
| `/mcp/panel` y sus diez herramientas de lectura (`readOnlyHint`) | `gateway/src/panel/mcp.mjs`, sobre `src/admin/servicio.mjs` |
| Ingreso con las reglas del panel (scrypt, bloqueo tras 5 intentos) | `verificarCredenciales` en `gateway/src/admin/auth.mjs`; el login del panel la usa también |
| Desactivar un usuario o resetearle la contraseña revoca sus conexiones | `revocarConexiones` en `auth.mjs` |
| «Conexiones» en el panel (botón arriba, al lado de «Cambiar contraseña») | `GET /admin/api/me/conexiones`, `POST /admin/api/me/conexiones/:id/revocar`; Biguá ve y desconecta las de todos |
| Base | `016_mcp_del_panel_oauth.sql` (§7.1) |
| Pruebas | `gateway/test/mcp_panel.test.mjs`: los casos de §3.7, con CIMD contra un documento simulado |

**Para ponerlo en producción:**

1. ~~Aplicar la `016` en el proyecto `sdrbot` de Supabase.~~ Hecho el 10/11 por el MCP de Supabase
   (con su fila en `mailgw.migration`). Verificado: las dos tablas con RLS, dueño `postgres` y sin
   permisos para `mailgw_app`, `mailgw_portal`, `anon` ni `authenticated`.
2. ~~Cargar `OAUTH_FIRMA` en Vercel~~ (proyecto `sdrbot-mail-gateway`). Cargada el 10/11 en
   Production, Preview y Development; la preview del PR la usa (un `/oauth/authorize` con un
   cliente inventado responde «no conoce ese cliente», no `server_error`).
3. Mergear el PR, para que `sdrbot.bigua.lat` tenga el código.
4. Probar con un usuario de Biguá desde claude.ai y desde Claude Code (§3.6), y mirar en los
   logs de Vercel la secuencia de una conexión buena.

### 9.2 Cómo quedó M2 (10/11)

| Pieza | Dónde |
|---|---|
| Quién puede decidir qué (`permisoDecidir`), lo que ve el orquestador (`SQL_BIGUA_DECIDE`) y la decisión con quién, rol y vía, vista previa sin guardar, destinatario fijo para el cliente y «primero gana» con quién se adelantó | `gateway/src/sdr/store.mjs` (`aprobar`, `aprobaciones`, `pendientes`) |
| `aprobacionesListar` y `aprobacionDecidir` (con `confirmar`; sin él, sólo la vista previa), el aviso al orquestador cuando decide el cliente y `aprueba` en la configuración del SDR | `gateway/src/admin/servicio.mjs`; rutas `GET /admin/api/clients/:c/aprobaciones` y `POST …/aprobaciones/:id/decidir` |
| `aprobacion_decidir` en el MCP (`destructiveHint`, sin `destinatario`) y `aprobaciones_listar` con `puede` en cada pendiente | `gateway/src/panel/mcp.mjs` |
| Pestaña **Aprobaciones** del cliente, el aviso en el Resumen y «Quién aprueba los mensajes» en Administración → Configuración del SDR | `gateway/src/admin/static/app.js` |
| `registro_aprobaciones` y `eventos_nuevos` del orquestador traen sólo lo que decide Biguá; `registro_pendientes(orquestador)` suma `aprobaciones_del_cliente`; `registro_aprobar` responde `no_permitido` o `ya_decidida` con quién | `gateway/src/sdr/ops.mjs`, `store.mjs`, `correo.mjs` |
| Reglas del orquestador: lo que decide el cliente se cuenta, no se presenta | `playbooks/orquestador/aprobaciones.md` y `resumen.md` |
| Límites (§6): 60 pedidos por minuto por usuario en `/mcp/panel`, 20 cambios, 30 por IP en los POST de `/oauth/*`; `Origin` desconocido, 403 | `gateway/src/panel/limites.mjs`, `mcp.mjs` y `oauth.mjs`. Los topes se cambian con `MAILGW_LIMITE_USUARIO`, `_CAMBIOS` e `_IP`; los orígenes, con `OAUTH_ORIGINS` |
| Pruebas | `gateway/test/aprobaciones_panel.test.mjs`: cada valor de `aprueba`, primero gana, destinatario, vista previa, envío real con lo que aprobó el cliente, lo que ven los bots, aislamiento, MCP, web, límites y `Origin` |

**Para ponerlo en producción:**

1. ~~Aplicar la `017` en Supabase.~~ Hecho el 10/11 por el MCP de Supabase, con su fila en
   `mailgw.migration`. Es compatible con el código de antes (sólo agrega columnas y una tabla).
   `bairesqa` quedó en `bigua`; el valor por defecto para los nuevos es `cliente_y_bigua`;
   `mailgw.limite` con RLS y sin permisos para `mailgw_app` ni `anon`.
2. ~~Publicar las reglas del orquestador en `canario`.~~ Versión `2026.11.10-5`, publicada el
   10/11: la `2026.11.10-4` con las secciones nuevas de `orquestador/aprobaciones` y
   `orquestador/resumen` (comprobado sección por sección contra `playbooks-sql`). `estable`
   sigue en `2026.11.10-3`; hoy ningún cliente está en `canario`.
3. Mergear el PR, para que `sdrbot.bigua.lat` tenga el código.
4. Pasar las reglas a `estable` (`playbooks-canal estable 2026.11.10-5`) cuando esté mergeado.
5. Elegir en cada cliente quién aprueba (Administración → Configuración del SDR): los que ya
   existen siguen en «Biguá» hasta que se cambie.

### 9.3 Cómo quedó M3 (10/11)

Decidido al arrancar: el cliente activa una campaña desde Claude sólo en autogestionado, con la
vista previa de lo que falta obligatoria; las listas pegadas, hasta unas 500 filas (un Excel grande,
en el panel); y un inventario con prueba de lo que el panel hace y el MCP no.

| Pieza | Dónde |
|---|---|
| Vista previa por transacción deshecha (`Simulacion`, `simulable`) en `ajustesGuardar`, `ajustesRestaurar`, `campanaCrear`, `campanaGuardar`, `campanaRestaurar`, `campanaDuplicar`, `noContactarAgregar` (que ahora acepta `valores`), `noContactarQuitar` y `cargaDeshacer`; en `whatsappGuardar`, la comparación con lo guardado | `gateway/src/admin/servicio.mjs`. Las rutas del panel no cambian: `simular` sólo lo pasa el MCP |
| Las herramientas de §4.2, con los esquemas armados de `CAMPOS_EMPRESA`, `CAMPOS_CAMPANA`, `COLUMNAS_CAMPANA`, `CAMPOS_DE` y `WHATSAPP_PROPS`; la huella de `campana_estado`; la lista pegada como CSV con las columnas ya asignadas | `gateway/src/panel/mcp.mjs` |
| WhatsApp en la ficha de `alta_cargar` (antes se cargaba sólo en el panel) | `ALTA_DESDE_CLAUDE.whatsapp` y `esquemaFichaAlta` en `servicio.mjs` |
| `SIN_MCP` y su prueba | `mcp.mjs` y `gateway/test/asistentes.test.mjs` |
| Pruebas | `gateway/test/gestion_mcp.test.mjs`: vista previa sin cambios, permisos por modo, activar con lo que falta y con huella, listas con comillas y comas, deshacer, aislamiento entre clientes, WhatsApp sólo de Biguá y en el alta |

**Para ponerlo en producción:** mergear el PR (no hay migración ni reglas nuevas) y reconectar el
conector en Claude, que guarda la lista de herramientas de la conexión anterior.

## 10. Decisiones abiertas

1. **ChatGPT.** El 401 en el saludo (§3.1) es lo que necesita Claude; ChatGPT necesita el
   saludo sin token. Si algún cliente usa ChatGPT, se suma la excepción de ASCI (`initialize`,
   `notifications/initialized`, `ping` y `server/discover` sin token, sólo para `openai-mcp/…`).
   Hasta entonces, no.
2. ~~**Valor por defecto de `aprueba`**~~: `cliente_y_bigua` para los nuevos; los que ya existían,
   `bigua` hasta que Biguá lo cambie (§7.2).
3. **CRM:** ¿el cliente aprueba también `crm_mapeo` y `crm_cambio`? Es su CRM, pero hoy el mapeo
   lo arma Biguá con él (`11`).
4. **Un usuario de sólo lectura** (`21` y `11` lo mencionan): si se crea, con el MCP del panel ve
   las herramientas de lectura y nunca `aprobacion_decidir`.
5. **Aviso al cliente cuando hay aprobaciones esperando** (mail diario o al momento). Sin aviso,
   el cliente sólo se entera si abre el panel o le pregunta a Claude.
