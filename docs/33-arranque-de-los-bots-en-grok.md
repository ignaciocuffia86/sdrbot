# Arranque de los bots del SDR en Grok

Esto es lo que se le pasa a un bot de Grok (o lo que hace el operador a mano) para dejar andando la
cuenta de Grok de un cliente. Es corto a propósito: **todo lo demás lo guía el `orquestador`** con
sus reglas publicadas (`playbooks/orquestador/alta.md`), que tienen versión y son una sola para
todos los clientes. Así este documento y las reglas no se contradicen.

Antes, en el panel: el cliente creado, el SDR activado (con su **zona horaria**: la de donde
prospecta, no la de Biguá) y los buzones cargados (`15` §1 a §6).

---

**Para el bot de Grok que arma la cuenta.** Reemplazá `<Cliente>` y `<cliente_id>` antes de
pasárselo.

> Armá la cuenta de Grok del SDR de Biguá para **<Cliente>** (cliente `<cliente_id>`). No pidas ni
> escribas secretos en el chat (claves, tokens, contraseñas, URLs de webhooks). Si algo no se puede
> hacer en Grok, no lo reemplaces por otra cosa: anotalo para el operador.
>
> 1. **Un bot por cada bot activo del cliente**, con su nombre exacto: los de Administración →
>    Operación → «Bots activos» en el panel (por ejemplo `orquestador`, `prospector` y
>    `seguimiento`; o, con bots de tarea única, `orquestador`, `scraper_apify`,
>    `segmentador_hubspot`, `contactos_asci`, `redactor`, `seguimiento` y `documentador_crm`,
>    `docs/34`). En cada uno, esta descripción y nada más (sin skills ni instrucciones propias):
>
>    «Bot «{bot}» del SDR de Biguá para <Cliente> (cliente `<cliente_id>`). Trabaja sólo con las
>    herramientas de SDRBOT y de los conectores que nombran sus reglas. Antes de hacer cualquier cosa pide sus
>    reglas con `reglas_manual` (bot «{bot}») y las sigue. No usa lo que recuerda de otras
>    conversaciones para decidir: lo que vale está en las reglas y en el registro. No guarda en
>    memoria datos de personas ni del cliente.»
> 2. **El conector SDRBOT**: `https://sdrbot.bigua.lat/mcp`, sin cabeceras. Pedile al operador que
>    toque **Conectar**, entre con **su usuario de Biguá** y elija **<Cliente>**.
> 3. Si el cliente usa ASCI, **el conector ASCI**: `https://mcp.bigua.lat/mcp`. El operador toca
>    **Conectar** y entra con el usuario de ASCI del cliente.
> 4. Mandale al `orquestador`: «Hacé el alta: pedí tus reglas con reglas_manual (bot
>    orquestador, tarea alta) y seguilas». Él crea sus routines, les pide las suyas a los otros
>    bots y le da al operador la lista de lo que hace él (las reglas personalizadas para pegar, las
>    notificaciones, Privacy Mode y las routines por consulta, que se piden en el chat de cada bot).
> 5. Cuando termine, pasale al operador lo que haya quedado pendiente. Tus propias routines quedan
>    pausadas.

---

**Cómo se sabe que quedó.** En el panel, el paso «Bots en Grok» del alta del cliente marca solas
sus cuatro partes: los bots llegan al gateway (al conectar), cada bot leyó sus reglas, cada routine
corrió una vez y cada routine por consulta consultó (`36`). Ese mismo paso descarga el archivo para Grok
(`29`), que trae todo lo de este documento con los datos del cliente.

**Lo que sigue siendo manual, y por qué.**

| Paso | Por qué no se automatiza |
|---|---|
| «Conectar» en cada conector | Es una autorización: la da una persona |
| Reglas personalizadas, notificaciones, Privacy Mode | Son pantallas de Grok: los bots no las configuran |
| Grupo «SDR · bots» (con bots de tarea única) | Lo arma el operador en Grok con todos los bots activos: por ahí se despiertan cuando se pasan trabajo (`34` §3) |
| Routines por consulta | Grok sólo deja crearlas y probarlas desde el chat del operador con cada bot (`36`) |
