# Bots modulares: un bot, una tarea, el mismo en todos los clientes

> **Reemplazado por `36-cinco-bots-en-grok.md`** (01/12/2026): sin combos ni cola de trabajo, cinco
> bots en Grok y las reglas de cada uno en el panel. Queda como registro del diseño anterior.

Estado: **construido** (01/12/2026): B1 (el gateway), B2 (las reglas) y B6 (sin `prospector`), con
los combos y el alta según el combo (§13). Reemplazó al `prospector` de `09` (que hacía de punta a
punta: buscar cuentas, elegir a quién, revelar, escribir y mandar) por un catálogo de bots de tarea
única. Cada cliente arma su combo. Ningún cliente estaba en producción: no quedó un camino de antes.

## 1. Por qué

- **Medir y ajustar.** Si el mismo bot usa ASCI para un cliente y Apify para otro, no se sabe si
  hace bien su trabajo: lo que cambia es la tarea. Con una sola tarea, igual en todos los
  clientes, sus números se comparan entre clientes y entre versiones de sus reglas.
- **Modularidad.** Una fuente nueva es un bot nuevo del catálogo, con su regla, sin tocar a los
  demás. Cada cliente activa sólo lo que usa.
- **Reglas cortas.** Cada bot tiene una regla sin ramas («si la fuente es…»).

Lo que se paga, y cómo se compensa (§8): más traspasos, más corridas y más bots que crear.

## 2. El catálogo

| Etapa | Bot | Tarea única | Herramientas |
|---|---|---|---|
| Producir cuentas | `buscador_avisos` | Cuentas con avisos de empleo recientes, con la señal de la campaña | ASCI (`avisos_recientes`) |
| | `scraper_apify` | Cuentas desde un actor de Apify, con la entrada de la campaña y su tope | Apify (cuenta de Biguá, §6) |
| | `segmentador_hubspot` | Cuentas del segmento que dice la campaña, en el HubSpot del cliente. Sólo lee | HubSpot por MCP, con el usuario del cliente |
| | *(lista del cliente)* | No es un bot: el gateway carga el Excel (`27`) y deja las cuentas como candidatas | — |
| Contactos | `contactos_asci` | Para cada cuenta, a quién escribirle (por los cargos de la campaña) y su mail o LinkedIn | ASCI (decisores, revelar) |
| Primer contacto | `redactor` | Escribe el mail y los textos de LinkedIn de cada persona, con un solo ángulo; pide aprobación en calibración y manda | SDRBOT (correo, Dripify) |
| Conversación | `seguimiento` | Respuestas, positivos, derivación (sin cambios) | SDRBOT |
| | `whatsapp` | Sin cambios | SDRBOT, WhatsApp Web |
| CRM | `documentador_crm` | Escribe en el CRM del cliente lo que dice su regla: contactados, respuestas, positivos y la ficha de R1 | HubSpot por MCP |
| Coordinación | `orquestador` | Plan del día, cupos por etapa, colas, aprobaciones, resumen | SDRBOT |

Combos:

| Cliente | Bots |
|---|---|
| Crombie | `segmentador_hubspot`, `scraper_apify` → `contactos_asci` → `redactor` → `seguimiento` → `documentador_crm`, más `orquestador` |
| BairesQA | `buscador_avisos` → `contactos_asci` → `redactor` → `seguimiento`, más `orquestador` (lo de hoy, partido) |

## 3. El contrato entre bots: etapas en el registro

El contexto no viaja en la cabeza de un bot: viaja por el registro. Cada bot **toma** trabajo de
una etapa y lo **deja** en la siguiente.

```
cuenta:  candidata ──(contactos_*)──▶ con_contactos ──(redactor)──▶ en_contacto ──▶ …
         señal, evidencia,            prospectos con mail o
         tesis, fuente, campaña       LinkedIn y su rol_compra
```

- **Productor → `candidata`.** Deja todo lo que el siguiente necesita: la señal (tipo, fecha,
  evidencia, resumen), la **tesis** (por qué hoy), la fuente (qué bot y con qué entrada) y la
  campaña. Una candidata sin tesis no pasa (el gateway la rechaza).
- **`contactos_*` → `con_contactos`.** Elige por los cargos de la campaña y el `rol_compra`, no por el
  ángulo del mensaje: así elegir y escribir quedan desacoplados. Deja el contacto, de dónde salió y
  si está verificado. Una cuenta sin nadie útil pasa a `descartada` con su motivo.
- **`redactor` → `en_contacto`.** Escribe con la señal y la tesis del registro, un solo ángulo para
  mail y LinkedIn.
- **`documentador_crm`** toma lo que el CRM todavía no tiene: contactados, respuestas, positivos.

**Tomar trabajo.** Herramienta nueva `trabajo_tomar(etapa, campana?, cantidad)`: reserva ítems para
la corrida durante un rato; si la corrida muere, vuelven a la cola. Dos bots no toman lo mismo y
nada queda colgado. `trabajo_dejar(…)` los pasa a la etapa siguiente (o a `descartada`, con motivo).
Reemplaza, para esto, a los pedidos entre bots, que son asincrónicos y sin garantía (`12`).

**Despertarse por el grupo de Grok.** Los bots del cliente están en un grupo de Grok, «SDR · bots».
Cuando un bot deja trabajo en una etapa, menciona en el grupo al que sigue («@contactos_asci: dejé 6
candidatas en jobs-apify») y ese bot hace una corrida sin esperar a su routine. El grupo sólo
despierta: lo que vale es la cola del registro (nada de datos de personas en el grupo, y no se
contesta una mención con otra si no hay trabajo nuevo). Las routines escalonadas de §7 quedan como
red: si nadie despierta a un bot, corre a su hora. El `orquestador` vela porque fluya: con
`trabajo_colas` (que trae la última corrida de cada bot) despierta al que tiene trabajo en cola y no
corrió en dos horas, y si sigue quieto se lo dice al operador.

**Cupos.** El `orquestador` fija por día y por campaña cuántas cuentas pasan por cada etapa (hoy:
`cuentas_por_dia`). El gateway hace cumplir los topes duros como hoy.

## 4. Medición por bot

Cada evento del registro ya guarda el bot y la versión de las reglas. Con la tarea única, esto se
compara entre clientes y entre versiones:

| Bot | Qué mide si hace bien su trabajo |
|---|---|
| Productores | Candidatas por día; **% que llega a `con_contactos`** (calidad de la cuenta); % descartadas (ICP, exclusión, duplicada); antigüedad de la señal; costo por candidata (corridas de Apify) |
| `contactos_asci` | % de cuentas con al menos un contacto; **rebote** del primer mail; créditos de ASCI por contacto |
| `redactor` | En calibración, **% aprobado sin editar** (las ediciones del operador ya quedan en la aprobación); respuestas y positivos cada 100 envíos; rechazos del gateway |
| `seguimiento` | Tiempo hasta contestar; clasificaciones corregidas por el operador; positivos derivados |
| `documentador_crm` | % de lo que tenía que estar en el CRM y está; errores del conector |
| `orquestador` | Etapas que se quedaron sin trabajo; aprobaciones que esperaron más de un día |

Dos usos: **ajustar un bot** (sus números de esta versión contra la anterior, en todos los
clientes) y **diagnosticar un combo** (si el `redactor` rinde mal sólo con las candidatas de un
productor, el problema está en el productor). Se ven en una vista «Bots» del panel y por una
herramienta del MCP del panel.

## 5. Configuración

- **`bots_activos` pasa a ser un catálogo con dependencias.** El gateway conoce cada bot, su etapa y
  sus herramientas. Una campaña no se activa si falta un bot de su cadena: su productor (según su
  origen, el bloque «Fuentes»), un `contactos_*` y el `redactor`.
- **El bloque «Fuentes» de la campaña** (el origen de las cuentas, cómo se arman en esa fuente, el
  tope de Apify y de dónde salen los contactos) dice qué productor la alimenta y es su entrada.
- **Reglas:** una carpeta por bot en `playbooks/`, con una sola tarea. La regla común sigue siendo
  una. `reglas_alta` devuelve las routines de los bots activos, como hoy.
- **Alta:** el arranque de `33` crea los bots del combo del cliente (la lista sale del panel) y el
  `orquestador` sigue con las routines.

## 6. Aislamiento y credenciales

- **Una cuenta de Grok por cliente.** Sus conectores (HubSpot con el usuario del cliente, Apify,
  ASCI) viven en su asiento y no los ve otro cliente.
- **Dentro del asiento**, todos los bots ven todos los conectores (`12` §3.6). Que sólo el
  `segmentador_hubspot` lea HubSpot y sólo el `documentador_crm` escriba lo imponen sus reglas y las
  reglas personalizadas de Grok («Ask first» para escribir); lo duro lo sigue frenando el gateway.
- **Apify corre con la cuenta de Biguá.** Se factura dentro del servicio. Para controlar el costo:
  el tope mensual de la cuenta de Apify como límite duro; un token por cliente si Apify lo
  permite, para ver el uso de cada uno; y el `scraper_apify` registra cada corrida en el gateway
  (`fuente_corrida`), que cuenta las del día contra el tope de la campaña y las rechaza de más.

## 7. Ritmo

Routines escalonadas; cada bot toma de su cola:

| Hora (del cliente) | Bot |
|---|---|
| 6:00 | Productores |
| 7:30 | `contactos_asci` |
| 9:15 | `redactor` (y lo aprobado a las 11:30 y 15:30) |
| 10, 13, 16, 19 | `seguimiento` |
| 18:00 | `documentador_crm` |

Si una etapa no corre, la siguiente trabaja con lo que quedó y el `orquestador` avisa.

## 8. Lo que cuesta, y cómo se compensa

| Costo | Compensación |
|---|---|
| Cada corrida paga leer reglas y bitácora: más bots, más costo fijo | Medir el uso por bot en Grok desde el primer día; juntar etapas si un bot casi no tiene trabajo |
| Más traspasos que pueden fallar | Cola con reserva (§3) y alertas del `orquestador` |
| El contexto pasa por escrito | La tesis es obligatoria en la candidata; se mide la calidad del productor por lo que logra el `redactor` |
| Más bots que crear en cada cuenta de Grok | Una vez por cliente; el panel dice qué combo crear |

## 9. Etapas

| # | Qué | Dónde |
|---|---|---|
| B1 | Etapas de la cuenta, `trabajo_tomar` y `trabajo_dejar`, catálogo de bots con dependencias, `fuente_corrida` | Gateway, migración |
| B2 | Reglas de `contactos_asci` y `redactor` (partiendo las del `prospector`), de los productores y del `documentador_crm` | `playbooks/` |
| B3 | Crombie: `segmentador_hubspot`, `scraper_apify`, `contactos_asci`, `redactor`, `documentador_crm` | Grok y panel |
| B4 | Métricas por bot: herramienta y vista «Bots» del panel | Gateway, panel, MCP del panel |
| B5 | BairesQA con su combo («Señal en avisos de ASCI») | Grok |
| B6 | Sacar el `prospector` (hecho el 01/12/2026: no había clientes en producción, migración `028`) | Todo |

El bloque «Fuentes» (PR #46) es parte de B1: sus campos quedan; sus reglas para HubSpot y Apify se
mudan a `segmentador_hubspot` y `scraper_apify`.

## 10. Decisiones

| # | Decisión |
|---|---|
| 1 | Un bot por tarea, igual en todos los clientes; cada cliente arma su combo |
| 2 | Nombres: los de §2 |
| 3 | Un solo `redactor` para mail y LinkedIn (un ángulo por persona) |
| 4 | HubSpot lo lee un bot por el MCP del asiento del cliente, no el gateway |
| 5 | Apify corre con la cuenta de Biguá |
| 6 | El `documentador_crm` entra para Crombie |

## 11. Lo construido en B1

Migración `027_bots_modulares.sql`, `gateway/src/sdr/bots.mjs` (el catálogo) y
`gateway/src/sdr/trabajo.mjs` (la cola). Herramientas nuevas del MCP de los bots:

| Herramienta | Qué hace |
|---|---|
| `registro_guardar_cuenta` con `etapa: "candidata"` | El productor deja la cuenta para el bot de contactos, con `fuente_detalle` y `fuente_ref`. Sin tesis: `candidata_sin_tesis`. Un productor sólo alimenta campañas de su origen (`fuente_no_es_de_la_campana`). Una cuenta ya en curso no vuelve a candidata (lo dice el aviso) |
| `trabajo_tomar(etapa, campana?, cantidad)` | Reserva por 120 minutos ítems de `candidata`, `con_contactos` o `crm`. Cada bot del catálogo toma sólo de su etapa (`etapa_de_otro_bot`). Las cuentas de una «Lista del cliente» sin trabajar cuentan como candidatas |
| `trabajo_dejar(items)` | `candidata` → `con_contactos` (con alguien con mail o LinkedIn) o `descartada` (con motivo); `con_contactos` → `en_contacto` (con alguien contactado o una aprobación pedida) o `descartada`; una persona del CRM → `documentado` (con `crm_id`); `liberar` la devuelve. Sin la reserva vigente del mismo bot: `sin_reserva` |
| `trabajo_colas()` | Por campaña activa: en cola, reservadas, hechas hoy y cupo de cada etapa, y personas pendientes del CRM |
| `fuente_corrida` | Antes de cada corrida de Apify; cuenta las del día contra «Corridas de Apify por día» (vacío: 1) y rechaza las de más (`tope_fuente`). Con `id`, completa `run_id` e `items` |

**Cupos.** Por campaña y por día del cliente, `cuentas_por_dia`: en cada etapa cuentan las cuentas
que pasaron a la siguiente hoy (un descarte no cuenta) más las reservadas.

**Pasos.** Cada cambio de etapa queda en `sdr.etapa_paso` con el bot, la corrida, la versión de las
reglas y el **productor** de la cuenta: es la base de las métricas de B4.

**Catálogo.** `bots_activos` acepta los bots de §2. Para activar una campaña tienen que estar su
productor, un bot de contactos y el `redactor` (faltante `bots_activos` en «Fuentes»); y no se puede sacar un bot que una campaña
activa necesita. El panel muestra qué hace cada bot en Administración → Operación.


## 12. Lo construido en B2

Una carpeta por bot en `playbooks/`, con su rol (`_bot.md`), su tarea y sus routines (`rutinas.json`),
en la hora del cliente como §7:

| Bot | Tarea | Routine | Qué hace |
|---|---|---|---|
| `buscador_avisos` | `diaria` | «SDR · candidatas», 6:00 | `avisos_recientes` con la señal de la campaña; deja candidatas con la señal, la tesis y el `job_id`, y anota a quien publicó (sin revelar) |
| `scraper_apify` | `diaria` | «SDR · candidatas», 6:00 | `fuente_corrida` antes de cada corrida, el actor con la entrada tal cual, candidatas con su ítem |
| `segmentador_hubspot` | `diaria` | «SDR · candidatas», 6:10 | Lee el segmento del detalle (sólo lee); candidatas con señal `segmento` y los contactos que ya tiene el cliente |
| `contactos_asci` | `diaria` | «SDR · contactos», 7:30 | Toma candidatas; elige quien publicó y quien decide, revela y las deja con contactos (o descartadas). También completa las cuentas de una Lista del cliente |
| `redactor` | `diaria`, `ejecutar_aprobados` | «SDR · primer contacto», 9:15; «SDR · aprobados», 11:30 y 15:30 | Toma cuentas con contactos; mail y LinkedIn con un ángulo por persona, calibración, carga en Dripify; las deja en contacto. Los seguimientos por mail (mail 2 y 3) |
| `documentador_crm` | `diaria` | «SDR · CRM», 18:00 | Toma personas con novedades; contacto y empresa si faltan (busca antes) y una nota con lo que pasó; no cambia lo que el cliente tiene |

Cambios en lo que ya estaba:

- `comun.md`: el catálogo en «Quiénes somos» y la sección nueva «La cola de trabajo».
- `orquestador/diaria`: con bots de tarea única no hay pedidos de cuentas; sección «Las colas»
  (`trabajo_colas`, etapas sin trabajo, reservas trabadas, listas terminadas).
- `orquestador/alta`: la regla personalizada de HubSpot según esté o no el `documentador_crm`
  (con él, crear contactos, empresas, notas y asociaciones va sin preguntar).
- `rutina.md`: la routine puede usar los conectores que nombran sus reglas (ASCI, Apify, HubSpot).

Pendiente para B3: cómo quiere el cliente que se documente en su CRM (propiedades, propietario,
pipeline). Hoy el `documentador_crm` hace lo mínimo y no cambia nada de lo que el cliente ya tiene.

## 13. Sin `prospector`, combos y el alta según el combo

**Sin `prospector` (B6).** Se sacaron sus reglas y sus routines, `registro_cuentas_de_lista` y el
camino de las cuentas sin etapa. Las cuentas de una «Lista del cliente» entran como candidatas al
cargar el archivo (productor `lista_cliente` en `sdr.etapa_paso`). Lo que `seguimiento` le pedía al
`prospector` va al `redactor` (escribirle a una persona derivada, cargarla en LinkedIn) o a
`contactos_asci` (el reemplazo de quien se fue, otro mail para un rebote). La migración `028` pasó a
los clientes que lo tenían al combo «Señal en avisos de ASCI».

**Combos** (`gateway/src/sdr/bots.mjs`):

| Combo | Bots |
|---|---|
| `senal_asci`, «Señal en avisos de ASCI» (por defecto) | `orquestador`, `buscador_avisos`, `contactos_asci`, `redactor`, `seguimiento` |
| `hubspot_apify`, «HubSpot y Apify, con CRM» | `orquestador`, `segmentador_hubspot`, `scraper_apify`, `contactos_asci`, `redactor`, `seguimiento`, `documentador_crm` |
| `lista_cliente`, «Lista del cliente» | `orquestador`, `contactos_asci`, `redactor`, `seguimiento` |

Se elige en Administración → Operación (o con `combo` en la ficha de `alta_cargar`) y se le suman o
sacan bots sueltos (`whatsapp`, por ejemplo). Lo que se guarda son los bots. El panel avisa qué bots
piden las campañas del cliente según sus «Fuentes».

**El alta según el combo.** Los pasos de conectores sólo van si el combo los usa; si no, quedan «no
aplica» solos:

| Paso | Va si el combo tiene |
|---|---|
| Usuario de ASCI | `buscador_avisos` o `contactos_asci` |
| Conector de HubSpot en Grok, con «Cómo se documenta en el CRM» (Empresa) | `segmentador_hubspot` o `documentador_crm` |
| Conector de Apify en Grok | `scraper_apify` |
| Grupo «SDR · bots» en Grok | siempre |

**El arranque en Grok sin copiar a mano.** `reglas_alta` devuelve el combo, cada bot con el texto
exacto de su descripción en Grok y los conectores que necesitan; `33` arma la cuenta con eso.
