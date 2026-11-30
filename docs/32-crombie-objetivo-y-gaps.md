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
| **LinkedIn antes que el correo** (F4: el correo espera el calentamiento) | Una campaña no se activa sin al menos un buzón (faltante `buzones` en `ajustes.mjs`) | Campañas sólo LinkedIn: sin buzón, el faltante pasa a ser el perfil de LinkedIn |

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

### 3.6 Diseño de la secuencia multicanal

Lo de 3.1 («mail a quien aceptó») pide lo que ya proponía la versión anterior: un objeto
**secuencia** en la campaña, con pasos que tienen canal, espera y condición («aceptó la
invitación», «no respondió en N días»), que el gateway hace cumplir igual que hoy el cupo. WhatsApp
entra como paso **después** de una señal de interés, que es lo que dice la propuesta (F2) y lo que
permite el gateway (`whatsapp_contacto_frio`, `21` §5).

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


## 6. Roadmap de desarrollo

Plan por etapas, de E1 a E7, ordenado por la fecha en que Crombie necesita cada cosa: LinkedIn sale
antes del 18/12, las respuestas de LinkedIn llegan en diciembre, el correo sale el 5/1 (después del
calentamiento y del parate de fin de año) y la primera revisión con números del correo es la de
fines de enero.

Regla para todas las etapas: lo que cambie la configuración de un cliente o de una campaña se suma
en el mismo PR a la pestaña del panel que corresponde, al asistente de alta o de campaña
(`PASOS_ALTA`, `PASOS_CAMPANA`), a `29`, a la ficha de `alta_cargar` y a la herramienta del MCP del
panel (`CLAUDE.md`, `gateway/test/asistentes.test.mjs`).

### E1 · LinkedIn con dos perfiles · para el 11/12

Destraba el arranque. Sin esto sale un solo perfil y con nota.

| Qué | Dónde |
|---|---|
| **Varios perfiles por cliente.** `sdr.dripify_cuenta` pasa a tener un perfil por fila (cliente, perfil, nombre, clave cifrada, campaña esqueleto, tope propio). Hoy la clave de la fila es el cliente. La «principal» se migra como primer perfil | Migración nueva; `gateway/src/sdr/dripify.mjs` (`configurar`, `conexion`, `tomarCupo`, `estado`, webhooks por perfil) |
| **Perfil por campaña.** La campaña elige su perfil; el reparto y los topes se cuentan por perfil. Un perfil restringido no frena a los demás (`21` §6.1) | `sdr.campana`, `ajustes.mjs`, orquestador (`playbooks/`) |
| **Invitación sin nota.** Opción por campaña: con o sin nota. Sin nota, `controlarCarga` no pide `sdr_nota`, la campaña esqueleto de Dripify no la usa y el texto por persona va en el mensaje 1 | `dripify.mjs`, reglas del `prospector`, `20` |
| **Campaña sólo LinkedIn.** Una campaña sin buzones se activa si tiene perfil; el faltante `buzones` pasa a ser «buzón o perfil de LinkedIn» | `ajustes.mjs` (faltantes), panel |
| **Lista de Lara.** Columnas de estado y tamaño que viajan a la nota de la cuenta; prueba con el archivo real | `gateway/src/sdr/carga.mjs`, `27` |
| Panel y MCP | Canales → LinkedIn con la lista de perfiles y «Probar» por perfil; asistente de alta con el paso de LinkedIn para varios perfiles; `ALTA_DESDE_CLAUDE` (la clave de Dripify no pasa por el chat) |

**Hecho cuando** las dos campañas de Crombie (lenders con el perfil de Lara, tecnología con el de
Toti) cargan prospectos sin nota, cada una en su perfil, con sus topes.

### E2 · Conversación y derivación · para el 18/12

Las primeras respuestas de LinkedIn llegan en diciembre.

| Qué | Dónde |
|---|---|
| **Oferta en la conversación.** Campo de campaña «Qué se ofrece en la conversación» (el Health Check), con «a quién no» (empresas de tecnología). Las reglas lo usan sólo al responder, nunca en el primer contacto | `ajustes.mjs`, reglas del `prospector` y del bot que responde |
| **Ficha de R1.** Al derivar un positivo se arma la ficha: señal o motivo, campaña y carnada, resumen de la cuenta, personas de la cuenta con las que hubo contacto, la conversación y un guion propuesto. Va en el correo de derivación a Lara y en la planilla o en HubSpot | `gateway/src/sdr/crm.mjs`, `26` |

**Hecho cuando** un positivo de prueba llega a Lara con su ficha y la respuesta no ofrece el Health
Check en el primer mensaje.

### E3 · HubSpot de Crombie · para el 23/12

Depende de que Chula dé el usuario. Tiene que estar antes de que salga el correo.

| Qué | Dónde |
|---|---|
| **`crm.exclusiones`.** Antes del primer contacto: cliente actual, deal abierto, «No contactar» o un dueño trabajándola. Lo excluido no se contacta y se anota por qué | `crm.mjs`, `11` §7 |
| **Mapeo de propiedades por cliente.** Qué propiedad de HubSpot es campaña, No contactar, origen y estado; si Crombie ya tiene equivalentes, se usan las suyas | `crm.mjs`, panel (Canales → CRM), `23` |
| **Registro de actividad.** Además de los positivos: contactado (por canal y campaña) y respondió. Sin borrar ni modificar lo que no creó el SDR | `crm.mjs`, `23` |
| **Historial para retomar conversaciones.** Cargar el export de LinkedIn de Lara (connections y mensajes) y la base de ex SalesDose como nota de cada cuenta, para las campañas de `reactivacion` | `carga.mjs`, `27` |

**Hecho cuando** una cuenta excluida en el HubSpot de Crombie no se contacta y un contacto nuevo
aparece en HubSpot con su campaña y su estado.

### E4 · Correo después de LinkedIn · para el 5/1

Arranca el correo.

| Qué | Dónde |
|---|---|
| **Paso de correo con condición.** Mail a quien aceptó la invitación (webhook de aceptación de Dripify), con su espera. Es el primer paso del objeto **secuencia** de 3.6: pasos con canal, espera y condición, que el gateway hace cumplir | `dripify.mjs` (webhook), `correo.mjs`, `sdr.campana`, reglas del `prospector` |
| **Horario de EE.UU.** Zona horaria por campaña (hoy es una por cliente), para que las pasadas de correo y de LinkedIn salgan en horario del destinatario | `gateway/src/admin/servicio.mjs`, `ajustes.mjs`, despertadores |

**Hecho cuando** quien aceptó la invitación recibe el mail 1 en su horario, y quien no aceptó no lo
recibe antes de lo que diga la campaña.

### E5 · Medición y reportes · para el 20/1

Para la revisión quincenal con números del correo.

| Qué | Dónde |
|---|---|
| **Variantes por carnada.** Dos o más versiones del mensaje dentro de una campaña, asignadas por cuenta, con respuestas, positivos y R1 por variante | `sdr.campana`, reglas del `prospector`, `store.mjs` |
| **Resumen de período.** Quincenal y mensual, por campaña y por variante: cuentas, contactos, aceptaciones, respuestas, positivos, R1 y cancelaciones; qué resonó y qué no. Lo lee el panel y su MCP, y se exporta a la planilla del piloto | Gateway, panel, MCP del panel |
| **R1, MQL y SQL.** Los carga Crombie (o Lara) en HubSpot o en la planilla; el gateway los lee para la conversión R1 → SQL y el costo por MQL del cierre del mes 3 | `crm.mjs` |

**Hecho cuando** el resumen quincenal sale del sistema sin armarlo a mano.

### E6 · Escala en EE.UU. · febrero

Cuando las listas de arranque se agoten.

- **Señales de EE.UU. en ASCI:** avisos de empleo de EE.UU. y las que nombra la propuesta
  (normativas, fusiones, migraciones de core), con peso por tipo en la campaña.
- **Fuentes del rubro:** NCUA para credit unions y, si se decide, Collective OS (P5).
- **Prioridad por empleados de tecnología** en la cuenta.
- **Campaña por ICP** (`28`) para EE.UU.
- **HubSpot como origen de las cuentas** (3.2, con el parámetro que define la campaña).
- **Varias condiciones en la secuencia** (3.6) y WhatsApp como paso después de una señal de interés.

### E7 · Si se confirma

Lo de §4: InMail, avisos por correo del sistema y el campo «Objetivo y contexto» de la campaña.

### Resumen

| Etapa | Qué destraba | Para | Depende de |
|---|---|---|---|
| E1 | LinkedIn con dos perfiles y sin nota | 11/12 | Credenciales y doble factor de los dos perfiles |
| E2 | Responder y derivar bien los positivos | 18/12 | E1 |
| E3 | Correo sin pisar a Crombie | 23/12 | Usuario de HubSpot (Chula) y P1 |
| E4 | Correo después de LinkedIn, en horario de EE.UU. | 5/1 | E1, E3 y el calentamiento de las casillas |
| E5 | Revisión con números | 20/1 | E4 y P4 |
| E6 | Escala | Febrero | P5 y P6 |
| E7 | Lo de §4 | — | Que Crombie lo confirme |
