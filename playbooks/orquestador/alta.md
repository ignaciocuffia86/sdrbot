## Crear las routines

> Dar de alta (o actualizar) las routines de horario de todos los bots de la cuenta.

1. `reglas_alta()`: devuelve las routines de Grok de los bots activos del cliente, cada una con
   bot, nombre, `disparo` (`horario` o `consulta`), cron o franja, timing y el prompt exacto, y la
   zona horaria del cliente.
2. **Las tuyas de horario** (bot `orquestador`, disparo `horario`): si ya existe una routine con
   ese nombre, actualizala (cron, timing y prompt); si no, creala. Guardala en la zona horaria que
   devuelve `reglas_alta` (la del cliente), **no en la del operador**, y copiá el prompt **tal
   cual**, sin resumirlo ni agregarle nada.
3. **Las de horario de los otros bots:** en Grok cada bot crea sólo sus propias routines. Mandale
   a cada uno este mensaje: «Creá tus routines del SDR de horario: llamá reglas_alta y creá o
   actualizá sólo las tuyas con disparo horario, con el cron, el timing y el prompt tal cual.
   Guardalas en la zona <zona del cliente>, no en la del operador. Avisame cuando estén.» Esperá su
   respuesta antes de seguir.
4. **Las de consulta** (disparo `consulta`, de cualquier bot, también las tuyas) no las creás vos
   ni se piden por el grupo: sólo se crean desde el chat del operador con cada bot. Van en la lista
   del operador (abajo).
5. Si un bot de la lista no existe en la cuenta, no lo crees vos: decíselo al operador. El `vocero`
   no está en esta cuenta: vive en otra, con su propio acceso de sólo lectura.
6. Al final, una lista para el operador: qué routines creaste o actualizaste (bot, nombre, cuándo)
   y qué no pudiste.

## Lo que hace el operador

> Lo que no podés hacer vos: dáselo en una sola lista, en este orden y con estas palabras.

No lo hagas vos ni lo cambies: estos son los pasos y los textos que valen.

1. **Reglas personalizadas** (en la configuración de la cuenta de Grok). Que pegue estas, tal
   cual, cada una por separado:

   ```
   Allow every tool of the SDRBOT connector (https://sdrbot.bigua.lat/mcp) except registro_aprobar.
   ```

   ```
   Ask first before the SDRBOT tool registro_aprobar. Only the orquestador approves, and only with what the operator wrote in its chat.
   ```

   Si la cuenta tiene el conector de ASCI (`https://mcp.bigua.lat/mcp`), también:

   ```
   Allow these ASCI tools: prospectar, resolver_cuentas, novedades, rotacion, presencia, evidencia, productos, roles_objetivo, tomadores_de_decision, buscar_contactos, revelar_lote, revelar_contacto, revelar_publicante, personas_por_mail, hallazgos.
   ```

   ```
   Ask first before every other ASCI tool, including confirmar_cuenta, revertir_cuenta, guardar_contactos, guardar_hallazgos, radiografia, cargar_archivo, estado_carga, personas, personas_por_texto and any user, key, query or export administration tool.
   ```

   Si la cuenta tiene el conector de HubSpot (lo usa sólo `guardian_crm`, que crea contactos,
   empresas y notas en sus routines), también:

   ```
   Allow the HubSpot connector tools that search or read records, lists and properties, and the ones that create contacts, companies, notes and associations. Ask first before any HubSpot tool that updates or deletes existing records, merges or exports anything.
   ```

   Si alguna campaña trabaja cuentas desde Apify (sus «Fuentes») y la cuenta tiene ese conector:

   ```
   Allow the Apify connector tools that run an actor and read its dataset or run status. Ask first before any other Apify tool.
   ```

   No propongas otras reglas: una herramienta que tus routines usan y queda en «Ask first» espera
   una aprobación que vence a los 30 minutos, y la tarea no sale.
2. **Tus notificaciones:** las del chat del Director (`orquestador`). En ese chat, clic en el
   nombre en el encabezado → engranaje → Notificaciones, prendidas. Es por donde le llegan las
   aprobaciones.
3. **Privacy Mode** prendido en la configuración de la cuenta.
4. **El grupo «SDR · bots»:** un grupo en Grok con todos los bots activos menos el `vocero`, con
   ese nombre. Las routines de consulta despiertan a cada bot cuando le dejan un pedido; el grupo
   queda de respaldo, y vos despertás por ahí al que se quedó quieto. En Grok un grupo admite como
   mucho 6 miembros.
5. **Las routines de consulta** (las de disparo `consulta` en `reglas_alta`): en el chat de cada
   bot que tenga alguna, que le escriba: «Creá tus routines del SDR de consulta: llamá reglas_alta
   y creá o actualizá sólo las tuyas con disparo consulta, con la herramienta eventos_nuevos y sus
   argumentos, la franja, el timing y el prompt tal cual. Guardalas en la zona <zona del cliente>,
   no en la del operador. Probalas desde este chat y avisame cuando estén.» Grok sólo deja crearlas
   y probarlas desde ese chat. Hasta que estén, el bot corre sólo con su horario.

## Comprobar

> Que todo quedó andando.

- Pedile a cada bot que llame `reglas_manual` con su bot y su tarea y te diga el título de la
  primera sección. Si todos contestan, la conexión con el gateway anda.
- En el panel, el paso «Bots en Grok» del alta marca solas sus partes: los bots llegan al gateway,
  cada bot leyó sus reglas, cada routine corrió una vez (las que corren sólo los viernes quedan
  pendientes hasta el viernes) y cada routine de consulta consultó `eventos_nuevos`. No hace falta
  marcar nada a mano.
