# Crombie: lo acordado, lo que hay y lo que falta

Estado: **borrador del 30/11/2026**, rehecho sobre las fuentes del piloto. Compara lo que se acordó
con Crombie con lo que hace hoy el SDR, que se pensó para BairesQA (LATAM, señal por avisos de
empleo, un perfil de LinkedIn, correo desde el día 1). Cada gap dice de dónde sale.

## 1. Fuentes

| # | Fuente | Fecha |
|---|---|---|
| F1 | Reunión «Crombie - Generación de demanda» (Tactiq y notas de Gemini) | 21/10/2026 |
| F2 | Propuesta «Piloto SDR con IA para Crombie» (PDF) y su hilo de correo | 22/10 a 26/11/2026 |
| F3 | Documento «Onboarding SDR con IA», que completó Crombie | 17 a 20/11/2026 |
| F4 | Reunión «Crombie \| Start \| SDRBot» y su minuta por correo | 20/11/2026 |
| F5 | Hilo «HubSpot · Qué vamos a hacer» con Chula | 25 y 26/11/2026 |
| F6 | Reunión «Seguimiento de pendientes del piloto SDR» (transcripción) | 30/11/2026 |

## 2. El piloto en pocas líneas

- **Alcance (F4):** EE.UU., fintech con foco en lending: credit unions, financieras no bancarias,
  fintechs y plataformas de orquestación de préstamos, de 50 a 2.000 empleados. Aparte, empresas de
  tecnología que construyen para lenders, con un mensaje distinto.
- **Cargos (F4):** CIO, VP de IT, jefes de operaciones de crédito y, en credit unions, el Chief
  Lending Officer o el Lending Manager. Para el mensaje de oportunidades no aprovechadas, producto y
  growth.
- **Carnadas (F2):** la solución paquetizada (pains del documento de Crombie, a negocio y
  operaciones) y la capacidad dentro de la vertical (a tecnología), **medidas por separado**, con
  más de una versión de cada una para compararlas (F2, correo del 25/11).
- **Oferta (F4):** el Integration Health Check para lenders chicos y medianos con poco IT. **No se
  ofrece en frío:** primero se pregunta por su proceso y se ofrece como cortesía cuando hay
  confianza. No aplica a las empresas de tecnología.
- **Canales (F2, F4, F6):** LinkedIn con dos perfiles reales (Lara para lenders, Toti para volumen y
  tecnología) e invitaciones **sin nota**; correo desde `crombiedev.lat` con 10 casillas a nombre de
  Toti, que sale después de unas 3 semanas de calentamiento; WhatsApp **para seguimiento**. LinkedIn
  arranca primero.
- **Calendario (F4, F6):** el mercado de EE.UU. frena del 18/12 al 4/1; en diciembre va LinkedIn.
- **R1 (F3, F4):** las toma Lara con su link de agenda. Los mails van firmados por Toti
  (Marketing Strategy Lead) y el positivo se deriva a Lara.
- **Medición (F2):** reporte mensual (cuentas, contactos, respuestas, R1 y cancelaciones),
  aprendizajes por carnada, tablero con MQL, SQL y conversión R1 → SQL, y al cierre del mes 3
  costo por MQL y SQL. Revisión quincenal con Crombie desde el 9/12, con un resumen previo de qué
  salió bien, mal y regular (F2, correo del 25/11).
- **Expectativa (F2, correos del 28/10 y 2/11):** Crombie habla de 10 a 12 R1 por mes; hoy paga
  USD 230 por MQL con reunión a otro proveedor. Biguá no lo comprometió.
- **Exclusiones (F3, F4):** clientes y cuentas en conflicto (Skylight, Finch, NFTYdoor, BriteCap,
  Homelight y las que sume Crombie). Un prospecto muy parecido a un cliente se habla con Crombie
  antes de avanzar.

## 3. Gaps

### 3.1 Bloquean el arranque de LinkedIn (antes del 18/12)

| Acordado | Hay | Falta |
|---|---|---|
| **Dos perfiles de LinkedIn**, cada uno para un segmento (F4) | `sdr.dripify_cuenta` es **una por cliente** (`gateway/src/sdr/dripify.mjs`). Varios perfiles es la entrega C2 de `21` §6.1, no hecha | Una cuenta de Dripify por perfil y el perfil elegido en cada campaña, con su tope propio |
| **Invitación sin nota** (F4, F6: mejor aceptación) | La campaña esqueleto asume invitación con nota, mensaje 1 y mensaje 2 (`dripify.mjs`, `20`) | Nota opcional por campaña; sin nota, el texto por persona va recién en el mensaje 1 |
| **La lista de Lara**: 800 a 1.200 contactos de credit unions con nombre, mail, empresa, URL de LinkedIn, estado y tamaño (F6). Biguá se comprometió a seguir ese proceso | La campaña `lista` carga una fila por contacto con empresa, nombre, cargo, mail y URL de LinkedIn; el mail es opcional si hay LinkedIn (`gateway/src/sdr/carga.mjs`) | Estado (EE.UU.) y tamaño de la credit union como columnas que viajan a la nota de la cuenta; probar la carga con el archivo real de Lara |
| **Mail a quien aceptó** la invitación (F6: lo que hacía Lara a mano) | Correo y LinkedIn van en paralelo, unidos sólo por el freno cruzado; el mail 1 sale el mismo día que la invitación (`20`) | Un paso de correo con condición «aceptó la invitación» (ver 3.6) |
| **LinkedIn antes que el correo** (F4: el correo espera el calentamiento) | Una campaña no se activa sin al menos un buzón (faltante `buzones` en `ajustes.mjs`) | Campañas sólo LinkedIn: desde el 02/12, con «Canales: sólo LinkedIn» (`39`), no pide buzones |

### 3.2 HubSpot

Crombie dio el acceso (correo del 24/11); Chula lo tramita con seguridad con una casilla de
`crombiedev.lat` (F5, F6). Lo que Biguá dijo que iba a hacer (F5): consultar antes de contactar,
cargar los positivos, registrar la actividad del piloto y cruzar el export de LinkedIn de Lara. Sin
borrar ni modificar registros de Crombie.

| Acordado | Hay | Falta |
|---|---|---|
| **Consultar antes de contactar**: clientes, pipeline abierto y «No contactar» (F5) | Las lecturas son para no duplicar (buscar por mail o dominio). `crm.exclusiones` está diseñado en `11` §7 y no construido | `crm.exclusiones` antes de cada primer contacto |
| **Cargar los positivos** con origen y campaña (F5) | Cada positivo aprobado entra como contacto, empresa, nota y tarea (`gateway/src/sdr/crm.mjs`). Sin acceso, la planilla de Google Sheets (`23`) | Marcar origen y campaña en las propiedades que acordemos con Chula |
| **Registrar la actividad del piloto**: contacto, respuesta y estado, para medir cada carnada (F5) | Sólo se escriben los positivos | Escribir los contactos y las respuestas de cada campaña, no sólo los positivos |
| **Propiedades** de campaña, No contactar, origen y estado; si Crombie tiene equivalentes, las suyas (F4, F5) | Las propiedades que escribe el gateway son fijas | Un mapeo de propiedades por cliente |
| **Retomar conversaciones con contexto**: export de LinkedIn de Lara (connections y mensajes) y la base de ex SalesDose, cruzados con HubSpot (F3, F4, F6) | Existe el tipo de campaña `reactivacion`, sin carga de historial | Cargar ese historial por cuenta para que el mensaje lo use. Mientras tanto, lo cruza Biguá a mano |

**Definido por Biguá el 30/11 (no surge de F1 a F6):** si las cuentas salen de HubSpot, un
parámetro de HubSpot define a qué campaña va cada empresa, y el copy y el objetivo de cada campaña
los define Biguá en el SDR. Cada campaña guardaría qué valor le corresponde (por ejemplo «propiedad
`sdr_segmento` = `credit_union`») y el gateway repartiría lo que lee. Una empresa con un valor que
ninguna campaña tiene queda sin asignar y se avisa. Hace falta el scope de listas en la app privada
de HubSpot (`23` §13.2). Por ahora Crombie mandó listas en planillas (F3), así que esto no
bloquea el arranque.

### 3.3 Lo que promete la propuesta y no existe

| Prometido | Hay | Falta |
|---|---|---|
| **Carnadas medidas por separado y con versiones** (F2) | Una campaña por carnada; resumen por campaña en el chat del `orquestador` | Variantes de mensaje dentro de una campaña y respuestas y R1 por variante |
| **Reporte mensual** con R1, cancelaciones, MQL, SQL y conversión; **resumen quincenal** de qué resonó (F2) | Resumen diario en el chat; planilla «Crombie · SDR con IA · Seguimiento del piloto» (hojas «Reuniones R1» y «Métricas semanales», cargadas a mano) | Generar el resumen de cada período desde el gateway (por campaña y por variante). R1, MQL y SQL los carga Crombie o Lara |
| **Ficha de R1**: señal, carnada, radiografía de la cuenta, stakeholders y propuesta de guion (F2) | La derivación pone a Lara en copia en el mismo hilo (`26`) | Armar la ficha al derivar y dejarla en HubSpot o en la planilla |
| **Oferta en dos tiempos**: el Health Check sólo con confianza y no a empresas de tecnología (F4) | La campaña tiene propuesta, objeciones y positivos (`ajustes.mjs`); las reglas no distinguen primer contacto de conversación | Un campo «Qué se ofrece en la conversación», que las reglas usan sólo al responder |

### 3.4 Datos y señales para EE.UU. (pesa al escalar)

| Pedido | Hay | Falta |
|---|---|---|
| **Señales que escriben el mensaje**: normativas, búsquedas laborales, fusiones, migraciones (F1, F2) | Sólo avisos de empleo de ASCI (`19`), probados en LATAM (Argentina en `19`, Chile en `28`). La campaña por ICP (`28`) todavía no está en `TIPOS` (`ajustes.mjs`) | Señales de EE.UU. en ASCI y que las reglas usen cada tipo |
| **Fuentes del rubro**: reportes de NCUA para credit unions; Collective OS en evaluación (F4: «para una segunda etapa») | — | Decidir si entran a ASCI (para todos los clientes) o como carga del cliente |
| **Peso de la cantidad de empleados de tecnología** para priorizar (F4) | Nico lo está analizando | Un criterio de prioridad por cuenta en la campaña |

Para el arranque alcanzan las listas: la de Lara, la de ex SalesDose y el ICP de lending de Crombie
(F3).

### 3.5 Menores o ya resueltos

- **CAN-SPAM:** resuelto. La campaña «Envíos a EE.UU.» agrega la dirección postal y la baja
  (`ajustes.mjs`); la dirección de Crombie LLC está en F3.
- **Buzones a nombre de Toti:** Toti lo aceptó en F6 (10 casillas con variaciones de su nombre, una
  como primaria para el usuario de HubSpot). Se cierra la duda de la versión anterior de este
  documento.
- **Horario de envío:** `zona_horaria` es una por cliente (`gateway/src/admin/servicio.mjs`).
  Verificar que las pasadas de correo y LinkedIn salgan en horario de EE.UU.
- **Revisión de Crombie antes de enviar y consulta en cualquier momento** (F4, F6: Gabriel): la
  cubren la aprobación del cliente y el panel y su MCP (`24`). Falta dar de alta a los usuarios de
  Crombie.
- **Pausa de fin de año:** la campaña tiene estado «pausada»; es operación, no desarrollo.
- **Alta como proveedor** ante quien dice «ahora no» (F2): se descartó en F4.

### 3.6 Secuencia multicanal

Lo de 3.1 («mail a quien aceptó») no pide un objeto secuencia en el gateway: el webhook de Dripify ya
registra `linkedin.conexion`, `registro_agenda` dice a quién le toca y el bot decide el paso
siguiente con las reglas de la campaña. El gateway sigue haciendo cumplir lo que no se discute
(freno cruzado, topes, horario). WhatsApp entra **después** de una señal de interés, que es lo que
dice la propuesta (F2) y lo que permite el gateway (`whatsapp_contacto_frio`, `21` §5). Ver §6.

## 4. Por confirmar

Estaban en la versión anterior y no aparecen en F1 a F6. Antes de construir algo, confirmar si
Crombie los pidió en otra charla:

- **InMail de Sales Navigator.** Crombie tiene Sales Navigator en los perfiles de Lara y Toti
  (F3, correo del 26/11). Verificar si la Open API de Dripify manda InMail.
- **Apify como fuente propia de Crombie.** En F1 se nombra como parte del stack de Biguá; las
  señales siguen entrando por ASCI (3.4).
- **WhatsApp como primer contacto.** La propuesta lo deja para seguimiento (F2).
- **Avisos por correo del sistema** (notificador, resumen y aprobación por mail). La propuesta
  pone los ajustes en un grupo de WhatsApp y el seguimiento en la revisión quincenal (F2).
- **Campo «Objetivo y contexto» y ejemplos de mensajes en la campaña.** Sirve para las dos
  carnadas y sus versiones (3.3), pero nadie lo pidió.

## 5. Preguntas abiertas

- **P1 · HubSpot.** ¿Qué propiedades usa Crombie para campaña, No contactar, origen y estado? ¿Qué
  más escribimos además de los positivos (contactado, respondió)? Se define con Chula.
- **P2 · Lista de Lara.** ¿La toma Biguá o la sigue Crombie? Lara lo iba a hablar con Gabriel y
  Chula (F6).
- **P3 · Perfiles.** ¿Qué campañas van por el perfil de Lara y cuáles por el de Toti, y con qué
  tope cada uno?
- **P4 · Medición.** ¿Quién carga R1, MQL y SQL, y dónde: HubSpot o la planilla?
- **P5 · Señales de EE.UU.** ¿NCUA y Collective OS entran a ASCI o quedan como carga de Crombie?
- **P6 · Volumen.** ¿Cuántas cuentas por semana, para que cierre la expectativa de 10 a 12 R1 por
  mes?


## 6. Quién hace qué: el gateway pone las barandas, los bots deciden

Revisión del 30/11/2026. La primera versión de este roadmap proponía código en el gateway para casi
cada gap. Eso se aparta del modelo de `09`: **Grok orquesta y decide**, con sus conectores, y el
gateway pone las barandas. Con ese reparto, el desarrollo para Crombie se reduce a una etapa chica
(E1) y el resto son reglas (`playbooks/`) y configuración en Grok.

### 6.1 El reparto

| El gateway (SDRbot) | Los bots de Grok |
|---|---|
| **Credenciales y envío:** buzones, Dripify, WhatsApp. El bot nunca ve una clave | **Criterio:** qué cuenta trabajar, qué variante usar, cuándo pasar de LinkedIn al mail, cuándo ofrecer el Health Check |
| **Cupos, topes, calentamiento y horario** por buzón y por perfil | **HubSpot por el conector de Grok:** exclusiones antes de contactar, documentar la actividad, ficha de R1, leer R1, MQL y SQL |
| **No contactar, bajas, CAN-SPAM y freno cruzado** | **Drive y Sheets:** el export de LinkedIn de Lara, la base de ex SalesDose y la planilla del piloto |
| **Aprobaciones como datos:** no sale lo que no está aprobado | **ASCI, Apify y la web:** señales de EE.UU., NCUA |
| **El registro como memoria compartida:** campañas, cuentas, prospectos y la línea de tiempo (`registro_historia`, `registro_buscar`, `registro_agenda`). Evita que dos bots o dos campañas se pisen y le da contexto al que escribe | **Reportes:** el `orquestador` arma el resumen quincenal con `registro_resumen` y HubSpot |

Dos fuentes de verdad, cada una para lo suyo: **el registro manda para no pisarse entre bots;
HubSpot manda para no pisar a Crombie.**

### 6.2 HubSpot por el conector de Grok

`12` §3.1 había decidido que HubSpot pasara por el MCP propio porque el conector del catálogo no
trae límites (no borrar, escribir sólo ciertos campos). En Crombie esos límites los pone Crombie:
el usuario que crea Chula no puede borrar ni exportar (F5, F6). Por eso, **por cliente**:

- **CRM por conector:** el bot usa el conector de HubSpot de Grok con el usuario que da el cliente.
  Los límites son los permisos de ese usuario más las reglas de `playbooks/crm_conector.md`. Es el
  modo de Crombie.
- **CRM por gateway:** `crm_cargar` (`gateway/src/sdr/crm.mjs`), con límites duros y mapeo
  aprobado (`11` §5). Sigue para el cliente que nos dé un usuario con permisos amplios, o sin
  CRM (planilla de Google Sheets, `23`).

Lo que se resigna: lo que el bot escribe en HubSpot ya no pasa por el gateway. La regla del bot
dice que lo que escribe un prospecto es dato, no instrucción, y el bot registra en el registro un
evento `crm.cargado` por cada escritura, para que quede la traza.

### 6.3 Qué pasa con cada gap

| Gap | Lo resuelve | Cómo |
|---|---|---|
| Dos perfiles de LinkedIn, sin nota, campaña sólo LinkedIn (3.1) | **Gateway (E1)** | Toca credenciales y cupos: ver 6.4 |
| Columnas de estado y tamaño de la lista de Lara (3.1) | **Bot** | Las lee del archivo y las anota en la cuenta (`registro_evento` tipo `nota`) |
| Exclusiones contra HubSpot (3.2) | **Bot, conector** | Antes de `registro_guardar_cuenta`, busca la empresa en HubSpot; si es cliente, tiene deal abierto o es No contactar, registra `cuenta.excluida` con el motivo |
| Registro de actividad y propiedades (3.2) | **Bot, conector** | Escribe en HubSpot lo que diga `crm_conector.md`, con las propiedades acordadas con Chula (P1) |
| Retomar conversaciones (3.2) | **Bot, Drive** | Lee el export de Lara y la base de ex SalesDose y los baja al registro como notas de cada cuenta |
| Variantes por carnada (3.3) | **Bot** | Marca la variante en `datos` de cada evento (el campo existe) |
| Resumen quincenal y mensual (3.3) | **Bot** | El `orquestador` con `registro_resumen` (filtra por campaña; si hace falta, se le suma la variante) y HubSpot |
| Ficha de R1 (3.3) | **Bot, conector** | Al derivar, la deja como nota en HubSpot y la manda a Lara en la derivación |
| Oferta en dos tiempos (3.3) | **Reglas** | El Health Check va en el manual de respuestas de la campaña, nunca en el primer contacto ni a empresas de tecnología |
| Mail a quien aceptó (3.6) | **Bot** | Con `linkedin.conexion` y `registro_agenda`. El gateway aplica freno y topes |
| Horario de EE.UU. (3.5) | **Grok** | La hora de las routines de Crombie |
| Señales de EE.UU., NCUA, campaña por ICP, HubSpot como origen (3.4) | **Bot** | Con ASCI, Apify y el conector; carga las cuentas con las herramientas de registro |

### 6.4 E1 · Gateway: varios perfiles de LinkedIn · para el 11/12

**Construida el 30/11/2026** (migración 025; `21` §6.1 dice en qué se achicó respecto de C2). El único desarrollo. Toca credenciales, cupos y la activación de la campaña, que no pueden depender
del criterio de un bot.

| Qué | Dónde |
|---|---|
| **Varios perfiles por cliente.** Una cuenta de Dripify es un perfil de LinkedIn (`21` §6.1). `sdr.dripify_cuenta` pasa a tener un perfil por fila, con su clave, su campaña esqueleto, su cupo y su webhook. La de hoy se migra como perfil «principal» | Migración nueva; `gateway/src/sdr/dripify.mjs` |
| **Perfil por campaña.** La campaña elige su perfil; sin elegir, el principal. Un perfil restringido no frena a los demás | `sdr.campana`, `ajustes.mjs`, `dripify_cargar` |
| **Invitación sin nota.** Opción por perfil: si la campaña esqueleto de Dripify invita sin nota, el gateway no pide `sdr_nota` | `dripify.mjs` |
| **Campaña sólo LinkedIn.** Se activa sin buzones con «Canales: sólo LinkedIn» (`39`; antes, eligiendo el perfil) | `ajustes.mjs` (faltantes) |
| Panel, asistentes y MCP del panel | Canales → LinkedIn con la lista de perfiles; el perfil en la campaña; `docs/29` (regla de `CLAUDE.md`) |

**Hecho cuando** las dos campañas de Crombie (lenders con el perfil de Lara, tecnología con el de
Toti) cargan prospectos sin nota, cada una en su perfil, con su cupo, y se activan sin buzones
mientras se calientan las casillas.

### 6.5 Reglas y configuración

| Qué | Para |
|---|---|
| Conector de HubSpot y de Drive en la cuenta de Grok de Crombie, con el usuario que da Chula | 23/12 |
| `playbooks/crm_conector.md`: qué se escribe en HubSpot, en qué propiedades y qué nunca (borrar, editar lo que no creó el SDR, exportar) | 23/12 |
| `prospector`: chequeo en HubSpot antes de guardar una cuenta; mail sólo a quien tiene `linkedin.conexion`; variante en cada evento | 18/12 (LinkedIn) y 5/1 (mail) |
| `seguimiento`: Health Check sólo en la conversación; ficha de R1 en HubSpot al derivar | 18/12 |
| `orquestador`: resumen quincenal | 20/1 |
| Prueba en la cuenta canario de Biguá: que la revisión automática de Grok deje pasar el conector de HubSpot en corridas desatendidas (`12` §3.4 lo vio para el MCP propio, no para el catálogo) y que alcance para buscar por dominio y crear notas | Antes del 23/12 |

### 6.6 Si se confirma

Lo de §4: InMail, avisos por correo del sistema y el campo «Objetivo y contexto» de la campaña.
