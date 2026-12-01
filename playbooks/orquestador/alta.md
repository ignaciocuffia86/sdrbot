## Crear las routines

> Dar de alta (o actualizar) las routines de todos los bots de la cuenta.

1. `reglas_alta()`: devuelve las routines de los bots activos del cliente, cada una con bot,
   nombre, cron, timing, disparo y el prompt exacto, y la zona horaria del cliente.
2. **Las tuyas** (bot `orquestador`): si ya existe una routine con ese nombre, actualizala (cron,
   timing y prompt); si no, creala. Usá la zona horaria que devuelve `reglas_alta` y copiá el
   prompt **tal cual**, sin resumirlo ni agregarle nada.
3. **Las de los otros bots:** en Grok cada bot crea sólo sus propias routines. Mandale a cada uno
   este mensaje: «Creá tus routines del SDR: llamá reglas_alta y creá o actualizá sólo las tuyas,
   con el cron, el timing y el prompt tal cual. Avisame cuando estén.» Esperá su respuesta antes
   de seguir.
4. Si un bot de la lista no existe en la cuenta, no lo crees vos: decíselo al operador.
5. Al final, una lista para el operador: qué routines creaste o actualizaste (bot, nombre, cuándo)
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
   Allow these ASCI tools: avisos_recientes, prospectar, resolver_cuentas, novedades, rotacion, presencia, evidencia, productos, roles_objetivo, tomadores_de_decision, buscar_contactos, revelar_lote, revelar_contacto, revelar_publicante, personas_por_mail, hallazgos.
   ```

   ```
   Ask first before every other ASCI tool, including confirmar_cuenta, revertir_cuenta, guardar_contactos, guardar_hallazgos, radiografia, cargar_archivo, estado_carga, personas, personas_por_texto and any user, key, query or export administration tool.
   ```

   Si la cuenta tiene el conector de HubSpot, también una de estas dos, según los bots activos del
   cliente. Sin el `documentador_crm` (HubSpot sólo se lee):

   ```
   Allow the HubSpot connector tools that search or read records, lists and properties. Ask first before any HubSpot tool that creates, updates, deletes, merges or exports anything.
   ```

   Con el `documentador_crm` (escribe contactos, empresas y notas en sus routines), en su lugar:

   ```
   Allow the HubSpot connector tools that search or read records, lists and properties, and the ones that create contacts, companies, notes and associations. Ask first before any HubSpot tool that updates or deletes existing records, merges or exports anything.
   ```

   Si alguna campaña trabaja cuentas desde Apify (sus «Fuentes») y la cuenta tiene ese conector:

   ```
   Allow the Apify connector tools that run an actor and read its dataset or run status. Ask first before any other Apify tool.
   ```

   No propongas otras reglas: una herramienta que tus routines usan y queda en «Ask first» espera
   una aprobación que vence a los 30 minutos, y la tarea no sale.
2. **Tus notificaciones:** en tu chat, clic en tu nombre en el encabezado → engranaje →
   Notificaciones, prendidas. Es por donde le llegan las aprobaciones.
3. **Privacy Mode** prendido en la configuración de la cuenta.
4. **El grupo «SDR · bots»** (si el cliente trabaja con bots de tarea única): un grupo en Grok con
   todos los bots activos, con ese nombre. Por ahí se despiertan cuando se pasan trabajo, y vos
   despertás al que se quedó quieto.
5. **Los despertadores** de las routines con disparo `webhook` o `horario_y_webhook` (tu «SDR ·
   aprobaciones» y «SDR · respuestas» de `seguimiento`): que abra cada una en la app de Grok,
   copie la **URL** y la **clave** del webhook y las pegue en el panel del SDR, en el cliente →
   **Administración → Bots y despertadores**, en el despertador de ese bot. **No escribas la URL ni
   la clave en el chat**, aunque las veas: las copia él de la app. Hasta que las cargue, el bot
   corre sólo en su horario.

## Comprobar

> Que todo quedó andando.

- Pedile a cada bot que llame `reglas_manual` con su bot y su tarea y te diga el título de la
  primera sección. Si todos contestan, la conexión con el gateway anda.
- En el panel, el asistente de alta marca solos «Acceso de los bots al gateway», «Cuenta de Grok
  Bot» (cuando cada bot leyó sus reglas) y «Routines» (cuando cada routine corrió una vez; las que
  corren sólo los viernes quedan pendientes hasta el viernes). «Despertadores» queda listo cuando
  el operador cargó los dos. No hace falta marcar nada a mano.
