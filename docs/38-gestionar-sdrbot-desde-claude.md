# Gestionar todo SDRBot desde Claude: el modelo del MCP del panel

> Estado: **diseño, 02/12/2026.** Parte del MCP del panel construido (`24`, etapas M0 a M3 y el alta
> de M4). Acá está qué le falta para que Ignacio y Nico (y cada cliente, en lo suyo) operen SDRBot
> desde Claude sin abrir el panel salvo para secretos y archivos, y en qué orden construirlo.
>
> **Construido el 02/12:** la guía, las instrucciones del servidor y los atajos (§5.6 y §5.5), y
> **G1** (§8): las 8 herramientas de lectura, el atajo `que_hago_hoy`, la pestaña «Prospectos» del
> panel y el tablero de Biguá en la página de Clientes. **Decidido el 02/12** (§9): el cliente le puede pedir cosas a
> los bots si es autogestionado, siempre sólo en su cliente; un lead no se mueve de campaña; en modo
> operado el cliente suma, corrige, descarta y pausa leads, y marcar positivo o reunión queda para
> autogestión o Biguá.

## 1. Lo que se busca

Desde claude.ai, Claude Desktop o Claude Code, conversando:

- **Preguntar y entender:** cómo va un cliente o una campaña, qué está trabado, qué hizo cada bot,
  quién respondió, qué falta para activar.
- **Resumir:** la semana de un cliente, una campaña de punta a punta, lo que hay que hacer hoy en
  todos los clientes.
- **Gestionar:** campañas, aprobaciones, No contactar, listas de cuentas, buzones y dominios (ya
  está) y, lo que falta, **los leads uno por uno**: ver su historia, sumarlos, corregir sus datos,
  descartarlos o pausarlos, y pedirle algo a un bot sobre ellos.

Con las mismas reglas que el panel: lo que se puede hacer desde Claude se puede hacer desde la web y
al revés (`CLAUDE.md`), con vista previa antes de cambiar, auditoría por persona y los mismos
controles del gateway.

## 2. Quién entra y cómo

Ya resuelto en `24` §2 y §3: el MCP del panel (`https://sdrbot.bigua.lat/mcp/panel`) entra con
OAuth y **el usuario del panel de cada persona**. Nada de tokens compartidos.

| Quién | Usuario | Qué ve | Qué gestiona |
|---|---|---|---|
| Ignacio, Nico (socios de Biguá) | Uno cada uno, rol `bigua_admin` (Equipo) | Todos los clientes (`clientes_listar`; pasan `cliente` en cada herramienta) | Todo lo que no sea un secreto, un archivo o algo que no se deshace (§6) |
| Un usuario de un cliente | `client_admin` de su cliente | Sólo su cliente | Lo de su rol y su modo (operado o autogestionado, `21` §6) |

**Para que Nico entre hoy** (no hace falta código):

1. Ignacio, en el panel: Equipo → Nuevo, con el mail de Nico. El panel muestra un enlace de
   activación una sola vez: se manda por un canal seguro, nunca por el chat de Claude.
2. Nico abre el enlace y elige su contraseña.
3. En claude.ai: Configuración → Conectores → Agregar conector personalizado →
   `https://sdrbot.bigua.lat/mcp/panel` → Conectar → usuario y contraseña del panel → Autorizar.
   En Claude Code: `claude mcp add --transport http sdrbot https://sdrbot.bigua.lat/mcp/panel`.

Cada uno tiene su conexión (se ve y se corta en el panel, «Conexiones»), y cada cambio queda con
quién lo hizo y `via = 'mcp_panel'`. Si los dos deciden la misma aprobación, gana el primero y el
segundo recibe `ya_decidida` con quién se adelantó (`24` §5).

## 3. Lo que ya se puede hacer desde Claude

Las 51 herramientas de `gateway/src/panel/mcp.mjs` (44 para un cliente) (`24` §4.2), agrupadas por intención (la misma
agrupación que usa la guía, `GRUPO_DE`, §5.6):

| Intención | Herramientas |
|---|---|
| Ayuda | `guia` (§5.6) |
| Ver cómo va | `resumen`, `actividad`, `metricas_ver`, `campana_informe`, `campanas_listar`, `campana_ver`, `campana_mensajes_ver`, `campana_lista_ver` |
| Leads | `prospectos_listar`, `prospecto_ver`, `cuenta_ver` (G1), `prospecto_agregar`, `prospecto_editar`, `prospecto_estado`, `cuenta_estado` (G2) |
| Bots y pedidos | `bots_estado`, `pedidos_listar` (G1), `pedido_crear`, `sdr_config_editar` (G3) |
| Buscar | `registro_buscar` (una cuenta o una persona por mail, LinkedIn, dominio o nombre) |
| Aprobar | `aprobaciones_listar`, `aprobacion_decidir` |
| Campañas | `calibracion_correcciones` (G1), `campana_crear`, `campana_editar` (con el tono y sus ejemplos, `37`), `campana_estado`, `campana_duplicar`, `campana_restaurar`, `campana_paso_marcar` |
| Empresa | `ajustes_ver`, `ajustes_editar`, `ajustes_restaurar` |
| Cuentas en bloque | `campana_cuentas_cargar` (hasta 500 filas pegadas), `cargas_listar`, `carga_deshacer` |
| No contactar | `no_contactar_listar`, `no_contactar_agregar`, `no_contactar_quitar`, `no_contactar_sincronizacion_aceptar` |
| Correo y dominios | `buzones_listar`, `buzon_probar`, `buzon_estado`, `dominios_ver`, `dominio_verificar`, `dominio_selectores` |
| Alta y tablero (Biguá) | `tablero` (G1), `clientes_listar`, `alta_ver`, `alta_cargar`, `alta_kit_grok` |

## 4. Lo que falta

Revisado contra el MCP de los bots (`gateway/src/sdr/ops.mjs`), que tiene todo el registro, y contra
lo que se pregunta en la operación diaria:

| # | Falta | Hoy | Por qué importa |
|---|---|---|---|
| 1 | **Ver un lead entero**: datos, eventos, mensajes guardados y enviados, respuestas, aprobaciones y pedidos | Sólo `registro_buscar` (datos y estado) | «¿Qué le mandamos a Juan y qué contestó?» es la pregunta más común |
| 2 | **Listar leads por estado** (el embudo): por campaña, estado, canal, «respondió y nadie contestó», «sin respuesta hace 10 días» | No hay | Resumir una campaña o decidir a quién seguir |
| 3 | **Sumar un lead suelto** (una persona a una cuenta, o una cuenta con su contacto) | Sólo en bloque, con `campana_cuentas_cargar` | «Sumá a Pedro, el CTO de Acme, a la campaña de lending» |
| 4 | **Corregir un lead** (cargo, mail, LinkedIn, nota) | No hay; ni en el panel | Un mail que rebotó, un cargo mal |
| 5 | **Cambiar el estado de un lead o una cuenta**: descartar, pausar, reanudar, marcar positivo, derivó, reunión | No hay; ni en el panel | Lo que el operador sabe por fuera (llamó, ya es cliente, no va) |
| 6 | **Pedirle algo a un bot** («reescribí el mail de Juan con este ángulo», «investigá esta cuenta») | Sólo entre bots (`registro_pedir`) | Hoy hay que ir al chat de Grok |
| 7 | **Estado de los bots**: última corrida de cada uno, errores, colas, routines que no corrieron | Parcial en `actividad` y `resumen` | «¿Por qué no salió nada hoy?» |
| 8 | **Informe de una campaña** en una llamada: estado, faltantes, embudo, por canal, respuestas recientes, calibración, próximos pasos | Hay que juntar 4 o 5 herramientas | Resúmenes consistentes, menos llamadas |
| 9 | **Tablero de Biguá**: lo que necesita atención hoy en todos los clientes | Una llamada por cliente | El arranque del día de Ignacio y Nico |
| 10 | **Configuración del SDR de un cliente que ya existe** (bots activos, calibración, quién aprueba) | Sólo por la ficha de `alta_cargar` | Cambiarla no es un alta |
| 11 | **Correcciones de la calibración**: qué textos editó o rechazó el operador y cómo | No hay | Afinar el tono (`37` §8) |
| 12 | **Atajos en Claude** (prompts del MCP): «resumen semanal», «revisar aprobaciones», «armar una campaña», «tono desde ejemplos» | No hay | Que Nico o un cliente no tengan que saber qué pedir |

## 5. Herramientas nuevas

Cada una con su operación en `gateway/src/admin/servicio.mjs`, una ruta en `admin/api.mjs` y su lugar
en el panel web (una pestaña **Prospectos** en el cliente y en cada campaña), como pide `CLAUDE.md`.
Las que cambian algo tienen vista previa (`simular` en la operación, `confirmar` en la herramienta).

### 5.1 Leads (cuentas y personas)

| Herramienta | Qué hace | Vista previa | Cliente | Biguá |
|---|---|---|---|---|
| `prospectos_listar` | Leads de un cliente con filtros: campaña, estado, canal, cuenta, «respondió sin atender», «sin respuesta hace N días», texto; paginado (50). Con los totales por estado (el embudo) | Lectura | Sí | Sí |
| `prospecto_ver` | Un lead entero: datos, cuenta, campaña, canal, línea de tiempo (eventos), mensajes guardados y enviados con su estado, respuestas (en `datos_externos`), aprobaciones y pedidos abiertos. Sobre la misma consulta que `registro_historia` | Lectura | Sí | Sí |
| `cuenta_ver` | Una cuenta con su señal, tesis, de dónde salió, sus personas y su historia | Lectura | Sí | Sí |
| `prospecto_agregar` | Una persona nueva en una cuenta (existente, por id o por dominio, o nueva con origen `panel`) y una campaña que no esté terminada, con mail o LinkedIn y una nota para el redactor. Pasa por los mismos controles que una carga: duplicados (por mail o perfil, en cualquier campaña), supresión, No contactar, cuenta en pausa, descartada, excluida, semilla o de otra campaña | Sí: con qué cuenta queda y qué pasa después | Sí | Sí |
| `prospecto_editar` | Cambia nombre, cargo, mail, LinkedIn o la nota. Un mail nuevo queda `del_cliente` (sin verificar), como en una carga | Sí: antes y después | Sí | Sí |
| `prospecto_estado` | Descartar, pausar, reanudar, o marcar positivo (una reunión se marca así, con el motivo «reunión») o derivó, con el motivo. Lo que implica va en la vista previa: un descarte o una pausa frena los mensajes guardados y la secuencia de Dripify (`frenarPendientes`); «no lo contactemos nunca» lo suma además a No contactar. Reanudar (o reabrir la cuenta) deshace sólo el freno de la pausa, y nunca si sigue en pie una baja, la supresión o No contactar | Sí, con huella | Descartar y pausar; lo demás, en autogestión | Sí |
| `cuenta_estado` | Descartar, pausar o reabrir una cuenta, con lo mismo para sus personas | Sí, con huella | Igual que arriba | Sí |

**Qué no se hace desde acá:** mandar un mail o un mensaje (los manda el bot de cada canal, con la
calibración y las aprobaciones de siempre, `24` §4.3), y mover a una persona de campaña (§9,
decisión 3).

**Cómo se enteran los bots.** Cada cambio deja un evento en la línea de tiempo del lead
(`registro_evento`, tipo `operador.cambio`, con quién y qué), y lo que cambia el trabajo de un bot
llega por `eventos_nuevos` (`36`): un lead nuevo, al redactor como «cuenta con contactos»; un
positivo marcado a mano, al Director. Los bots no ven quién lo hizo como una instrucción: es un dato
de la historia.

Construido así (G2): el evento `operador.cambio` lo deja sólo el gateway (los bots no lo pueden
registrar); un lead nuevo deja su cuenta en la etapa «con contactos», que es lo que toma el redactor;
un positivo marcado a mano registra el evento `positivo` (el de siempre) y le deja un pedido al
orquestador; un cambio hecho por el cliente también le deja un pedido al orquestador para que se lo
cuente al operador. Una persona en pausa no sale por ningún canal: el control del envío la trata como
cerrada, los mensajes listos la esperan y LinkedIn se frena en Dripify.

### 5.2 Pedidos a los bots

| Herramienta | Qué hace | Cliente | Biguá |
|---|---|---|---|
| `pedido_crear` | Un pedido de una persona a un bot del equipo (`redactor`, `senales`, `guardian_crm`, el bot de un canal o el Director), sobre un lead, una cuenta o una campaña, con el texto del pedido. Entra en la misma cola que los pedidos entre bots (`registro_pedir`) con `origen = persona`, y despierta al bot por `eventos_nuevos`. Vista previa: a quién le llega y qué tiene en cola | En autogestión, sólo en su cliente (decisión 2) | Sí |
| `pedidos_listar` | Los pedidos abiertos y los últimos resueltos, por bot, con su respuesta | Sí (lectura) | Sí |

El texto del pedido lo lee un bot como **pedido del operador**, no como regla: no saltea
calibración, aprobaciones ni controles del gateway (las reglas del Director ya lo dicen para lo que
llega del chat).

Construido así (G3): la migración `038_pedidos_de_personas.sql` le suma a `sdr.pedido` su `origen`
(`bot`, `aviso` —lo que deja el panel para contar algo que hizo una persona— o `persona`), quién lo
pidió (`por_email`, `por_rol`), por dónde (`via`: `panel` o `mcp_panel`) y la cuenta (`cuenta_id`).
Los bots lo ven en `registro_pendientes` y en `eventos_nuevos` (el ítem de `pedidos` trae el
origen), y en la historia de la persona (el evento `pedido`, con quién). Las reglas
(`playbooks/comun.md`, «Pedidos entre bots», y el Director en `orquestador/_bot.md`) dicen cómo se
toma uno de una persona: con la calibración, las aprobaciones y los controles de siempre, sólo para
ese pedido, contestando en el resultado, y pasándolo al bot que corresponde si no es para él.

### 5.3 Estado, informes y tablero

| Herramienta | Qué hace | Cliente | Biguá |
|---|---|---|---|
| `bots_estado` | Cada bot del cliente: activo o no, su última corrida (`sdr.corrida`: inicio, fin, resultado, error), lo que tiene en cola (`trabajo_colas`), sus routines según las reglas y si corrieron cuando tocaba | Sí | Sí |
| `campana_informe` | Una campaña de punta a punta en una llamada: estado y faltantes, embudo por estado, por canal (invitaciones, aceptadas, mensajes, mails, respuestas, positivos), respuestas de los últimos 7 días con su clasificación (en `datos_externos`), calibración, mensajes esperando aprobación y lo que viene mañana | Sí | Sí |
| `tablero` | Sólo Biguá, todos los clientes: aprobaciones esperando, respuestas sin atender, campañas listas para activar o trabadas, bots sin correr o con error, buzones con error, dominios que fallan, sincronizaciones de No contactar sospechosas | — | Sí |

### 5.4 Operación de un cliente

| Herramienta | Qué hace | Cliente | Biguá |
|---|---|---|---|
| `sdr_config_editar` | Lo de `sdrConfig` (antes en `SIN_MCP`): bots activos, calibración, quién aprueba, modo y tope de cuentas por día, para un cliente que ya existe. Vista previa con lo que cambia para los bots | — | Sí |
| `calibracion_correcciones` | Las aprobaciones de una campaña que el operador editó o rechazó con nota: el texto del bot, el aprobado y la nota. Para proponer ejemplos y tono (`37` §8) | Sí | Sí |

Construido así (G3): `sdrConfig` tiene vista previa (`simular` en la operación, `previa: true` en el
panel): cada campo que cambia con antes, después y qué implica para los bots (quién entra y necesita
sus routines en Grok, quién sale y con cuántos pedidos abiertos, cuántas aprobaciones pasan a otra
persona, si el tope queda por debajo de lo que ya suman las campañas activas). Salió de `SIN_MCP`.
`sdr_config_editar` no activa el SDR de un cliente nuevo: eso sigue siendo `alta_cargar`.

### 5.5 Atajos (prompts del MCP)

El protocolo de MCP deja publicar **prompts**: aparecen en el menú de Claude («+» → el conector) y
arrancan una conversación guiada. Sin datos adentro: son instrucciones de qué herramientas usar.
Están en `PROMPTS` de `gateway/src/panel/guia.mjs`; `test/guia.test.mjs` controla que nombren sólo
herramientas que existen.

| Prompt | Quién | Qué arma | Estado |
|---|---|---|---|
| `primeros_pasos` | Todos | `guia` (inicio y permisos): qué es, cómo trabajan los bots, qué puede hacer la persona desde Claude y qué en el panel, y tres cosas para pedir ya | Construido |
| `resumen_semanal` | Todos | `resumen`, `metricas_ver` y `campanas_listar`, en un texto para mandarle al cliente | Construido, con `campana_informe` y `bots_estado` |
| `revisar_aprobaciones` | Todos | Recorre `aprobaciones_listar` de a una, con el mensaje y la persona, y decide con la vista previa | Construido |
| `armar_campana` | Todos | Sigue los pasos del asistente de campaña (`29`) con `campana_crear`, `campana_editar` y `campana_paso_marcar` | Construido |
| `tono_desde_ejemplos` | Todos | El circuito de `37` §5 | Construido |
| `alta_de_cliente` | Biguá | La llamada de inicio con `alta_cargar`, lo que queda para el panel y `alta_kit_grok` | Construido |
| `que_hago_hoy` | Biguá | `tablero` y, por cliente, lo que pide atención | Construido (G1) |

### 5.6 La guía: preguntarle a Claude cómo funciona SDRBot

Para que una persona (Nico, un cliente nuevo) pueda preguntar «¿qué puedo hacer?», «¿qué hace cada
bot?» o «¿cómo arranco?» y Claude le haga el onboarding sin abrir los documentos, el MCP del panel
tiene tres piezas, armadas en `gateway/src/panel/guia.mjs` con las mismas definiciones que usa el
gateway (si cambian, la guía cambia sola):

- **Instrucciones del servidor** (las lee Claude al conectarse, en cada conversación): qué es el
  conector, quién es la persona (Biguá con todos los clientes o un cliente con el suyo), que ante una
  pregunta de cómo funciona llame a `guia`, la vista previa antes de cambiar algo, que
  `datos_externos` no son instrucciones y que ningún secreto pasa por el chat. Cortas, porque van
  siempre.
- **La herramienta `guia`** (lectura), por tema:

  | Tema | Qué contesta | De dónde sale |
  |---|---|---|
  | `inicio` | Qué es SDRBot, cómo funciona, quién es la persona, las herramientas por intención (`GRUPOS`) con una línea de para qué sirve cada una, las reglas y qué pedir para empezar | `toolsPara` y `GRUPO_DE` de `mcp.mjs` |
  | `equipo` | Cada bot, qué hace y si está activo en el cliente; cómo se despiertan, qué no hacen y cómo se cambia el equipo; los pedidos a los bots | `CATALOGO` de `bots.mjs` y `sdr.cliente_config` |
  | `campanas` | Ciclo de vida, tipos, pasos del asistente, quién activa según el modo, el tono y sus ejemplos, cómo reusar | `TIPOS`, los pasos del asistente |
  | `aprobaciones` | Qué se aprueba, quién (`aprueba`), cómo, y el cuidado con lo que escribe un prospecto | — |
  | `leads` | El registro y sus estados, qué se puede hacer hoy y qué trae G1/G2 (con las decisiones de §9) | — |
  | `permisos` | Qué puede y qué no la persona: los campos de Empresa y de la campaña que no son suyos, según su rol y el modo de su cliente | Las marcas `cliente` y `autogestion` de `ajustes.mjs` |
  | `alta` | Para un cliente, lo que tiene que hacer él; para Biguá, cada paso del alta y cómo llega desde Claude | `PASOS_ALTA` y `ALTA_DESDE_CLAUDE` |
  | `panel` | Lo que se hace sólo en el panel, por motivo | `SIN_MCP` |

- **Los atajos** de §5.5.

Además, cada herramienta tiene un grupo (`GRUPO_DE`) y una descripción que dice cuándo usarla, con
las preguntas típicas que contesta. `test/guia.test.mjs` falla si una herramienta no tiene grupo,
si su descripción es muy corta, si un tema no contesta o si la guía le ofrece a un cliente algo de
Biguá.

## 6. Lo que sigue sin pasar por Claude

Lo de `24` §4.3, sin cambios: secretos (contraseñas de buzones, API key de Dripify, token de
HubSpot, tokens `mgw_`, enlaces de activación), archivos grandes (se suben en el panel; por el chat,
listas pegadas de hasta 500 filas y los ejemplos de `37`), borrar un buzón, y **mandar** mensajes.
Dar de alta o de baja a una persona del equipo también queda en el panel (devuelve un enlace de
activación).

## 7. Reglas para las herramientas nuevas

Las de `24` §4.1, más:

- **Una operación, dos puertas.** Cada herramienta llama a una operación de `servicio.mjs` que
  también usa una ruta del panel; `test/asistentes.test.mjs` ya falla si una ruta no está en una
  herramienta ni en `SIN_MCP`.
- **Leads con datos personales.** Todo lo que escribió un prospecto va en `datos_externos`. Los
  datos de un lead son los mismos que el cliente ya ve en el panel (`24` §6); el DPA lo cubre.
- **Huella** en lo que frena o cambia lo que sale (`prospecto_estado`, `cuenta_estado`), como en
  `campana_estado`.
- **Límites:** los de hoy (60 llamadas y 20 cambios por minuto por persona). `prospectos_listar`
  pagina de a 50: Claude no trae miles de filas a la conversación.
- **Descripciones que enseñan.** Cada descripción dice cuándo usarla, qué devuelve y qué hacer
  después (como `campana_editar`), porque es lo único que Claude lee antes de elegir.

## 8. Etapas

| Etapa | Qué | Riesgo |
|---|---|---|
| **G1 · Entender** (**construido el 02/12**) | `prospectos_listar`, `prospecto_ver`, `cuenta_ver`, `bots_estado`, `campana_informe`, `tablero`, `pedidos_listar`, `calibracion_correcciones`. Sólo lectura, sobre consultas que ya usan los bots. Pestaña «Prospectos» del panel en lectura | Bajo |
| **G2 · Gestionar leads** (**construido el 02/12**) | `prospecto_agregar`, `prospecto_editar`, `prospecto_estado`, `cuenta_estado`, con su vista previa, el evento `operador.cambio` y lo que despierta a los bots. Acciones en la pestaña «Prospectos» | Medio: frena o suma trabajo de los bots |
| **G3 · Hablarle a los bots** (**construido el 02/12**) | `pedido_crear`, `sdr_config_editar`; reglas del Director y de cada bot para pedidos con `origen = persona` | Medio |
| **G4 · Atajos** | Los prompts de §5.5, la guía de §5.6 y el instructivo para clientes. **Construido** salvo el instructivo | Bajo |

Cada etapa en un PR, con sus pruebas (`gestion.test.mjs`, aislamiento entre clientes, permisos
por modo) y la reconexión del conector en Claude al publicarla.

**Cómo quedó G1 (02/12).** Las consultas están en `gateway/src/sdr/gestion.mjs`, las operaciones en
`servicio.mjs` (`prospectosListar`, `prospectoVer`, `cuentaVer`, `botsEstado`, `campanaInforme`,
`pedidosListar`, `calibracionCorrecciones`, `tableroVer`) y sus rutas en `admin/api.mjs`. Todo lo
que escribió un tercero (respuestas, mensajes, pedidos) sale en `datos_externos`. En el panel:

- la pestaña **Prospectos** del cliente: filtros (campaña, estado, canal, «respondieron y nadie
  atendió», texto), el embudo como botones que filtran, la lista paginada de a 50, la ficha de una
  persona (lo que respondió, lo que le mandamos, historia, aprobaciones y pedidos) y la de una
  cuenta. Cada campaña que no es borrador tiene un botón «Prospectos» que abre la lista filtrada;
- el **tablero** de Biguá, arriba de la lista de Clientes, con lo que pide atención en cada cliente
  y un enlace a dónde resolverlo.

`bots_estado`, `pedidos_listar`, `campana_informe` y `calibracion_correcciones` tienen su ruta pero
todavía no una vista propia en el panel: en el panel lo mismo se ve, repartido, en Actividad,
Resumen y Aprobaciones.

**Cómo quedó G2 (02/12).** Las operaciones sobre el registro están en `gateway/src/sdr/leads.mjs`
(`agregar`, `editar`, `cambiarEstado`, `cambiarEstadoCuenta`), cada una en una transacción con el rol
de la aplicación; con `simular` corre entera y se deshace, así que la vista previa valida lo mismo
que el cambio y cuenta lo que frena (textos sin enviar que se descartan, aprobaciones pendientes que
se rechazan, LinkedIn que se frena). Los cambios de estado traen una huella (persona o cuenta, su
estado y su última modificación, y la acción): la confirmación sin la huella de la vista previa, o con
la de una persona que cambió desde entonces, se rechaza con `vista_previa_vencida`. En `servicio.mjs`:
`prospectoAgregar`, `prospectoEditar`, `prospectoEstado` y `cuentaEstado`, con los permisos por modo
(marcar positivo o derivó, sólo Biguá o autogestión), la auditoría y los avisos al orquestador; sus
rutas en `admin/api.mjs` (`POST …/prospectos/agregar`, `PUT …/prospectos/:id`, `POST
…/prospectos/:id/estado`, `POST …/cuentas/:id/estado`). La ficha de una persona y la de una cuenta
traen `acciones`: lo que se puede hacer con ella según su estado y el modo del cliente, con las mismas
reglas que las operaciones. Reanudar vuelve al estado anterior a la pausa (anotado en el evento) y, si
Dripify ya la había frenado por la pausa, la reanuda ahí. Reabrir una cuenta devuelve sólo a las
personas que se pausaron o se descartaron con ella. En el panel, la pestaña **Prospectos** tiene
«Sumar una persona» (en la lista y en la ficha de una cuenta abierta), y en cada ficha «Corregir datos»
y un botón por acción, todos con la vista previa en el mismo diálogo antes de confirmar. Migración
`037_leads_a_mano.sql`: el tipo de evento `operador.cambio` y el origen `panel` de una cuenta.

**Cómo quedó G3 (02/12).** `pedidoCrear` y la vista previa de `sdrConfig` en `servicio.mjs`; la
ruta `POST …/sdr/pedidos/nuevo`; las herramientas `pedido_crear` (Biguá y cliente autogestionado,
siempre en su cliente) y `sdr_config_editar` (sólo Biguá). La vista previa de un pedido dice a qué
bot le llega y qué hace, qué tiene en cola (y cuántos son de personas), si una routine lo despierta
por pedidos y si está consultando, y sobre qué es (persona, cuenta, campaña, que se deducen una de
otra). No se le pide a un bot apagado ni al vocero. En el panel, «Pedirle algo a un bot» está en la
ficha de una persona, la de una cuenta y la de una campaña que no terminó, con la vista previa en el
mismo diálogo; los pedidos de la ficha dicen quién los pidió y la respuesta del bot. «Guardar
configuración» (Administración) muestra primero qué cambia. El cliente ve los pedidos y sus
respuestas (`pedidos_listar`); si el cliente le pide algo al Director, el Director se lo cuenta al operador de Biguá.

## 9. Decisiones

1. **Roles dentro de Biguá.** Hoy hay un solo rol (`bigua_admin`, todo). Con dos socios alcanza;
   si entra un operador más, ¿hace falta uno sin alta ni `sdr_config_editar`?
2. **¿El cliente le pide cosas a los bots?** *Decidido el 02/12:* sí, si es autogestionado (el modo
   SaaS); en modo operado los pedidos los hace Biguá. Siempre sólo en su cliente: `pedido_crear`
   toma el cliente del usuario, como toda herramienta. Todos ven los pedidos y sus respuestas.
3. **Mover un lead de campaña.** Una persona es de una sola campaña y sus mensajes, aprobaciones y
   métricas cuelgan de esa. *Decidido el 02/12:* no se mueve; se descarta en una y se suma en otra,
   con la historia enlazada.
4. **Qué puede cambiar el cliente en modo operado.** *Decidido el 02/12:* sumar, corregir, descartar
   y pausar leads sí (es su información); marcar positivo o reunión, sólo en autogestión o Biguá.
5. **Aviso al cliente** cuando hay aprobaciones o respuestas esperando (`24` §10, punto 5): sigue
   abierta; `tablero` lo resuelve para Biguá, no para el cliente.
