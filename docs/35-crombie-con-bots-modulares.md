# Crombie con los bots modulares: el proceso de punta a punta y lo que falta

> **Reemplazado por `36-cinco-bots-en-grok.md`** (01/12/2026): sin combos ni cola de trabajo, cinco
> bots en Grok y las reglas de cada uno en el panel. Queda como registro del diseño anterior.

Estado: **borrador del 01/12/2026**, para revisar con Biguá antes de rearmar la cuenta de Grok de
Crombie. Toma el requerimiento de `32` (fuentes F1 a F6) y lo que Biguá definió el 30/11 para la
primera campaña (Apify para buscar avisos, HubSpot por tag para segmentar, ASCI para los
contactos), y lo recorre con la plataforma tal como queda con `34` (bots de tarea única, combos, sin
`prospector`). Al final, cada pedido con su estado: cubierto, a medias o gap.

## 1. Lo que pidió Crombie, en una página

- **A quién:** EE.UU., lending. Credit unions, financieras no bancarias, fintechs y plataformas de
  préstamos, de 50 a 2.000 empleados. Aparte, empresas de tecnología que construyen para lenders,
  con otro mensaje. Cargos: CIO, VP de IT, operaciones de crédito, Chief Lending Officer.
- **Dos carnadas, medidas por separado y con versiones:** la solución paquetizada (a negocio y
  operaciones) y la capacidad en la vertical (a tecnología).
- **Oferta en dos tiempos:** el Integration Health Check no va en frío; se ofrece cuando hay
  confianza, y nunca a las empresas de tecnología.
- **Canales:** LinkedIn primero, con dos perfiles reales (Lara para lenders, Toti para tecnología y
  volumen), invitación sin nota. El correo, desde `crombiedev.lat` (10 casillas de Toti), después
  de unas 3 semanas de calentamiento, y idealmente a quien ya aceptó la invitación. WhatsApp sólo
  para seguir a quien mostró interés.
- **De dónde salen las cuentas:** la lista de Lara (800 a 1.200 contactos de credit unions), los
  segmentos que Crombie marca con un tag en su HubSpot, y avisos de empleo de EE.UU. con Apify.
- **HubSpot:** consultar antes de contactar (clientes, negocios abiertos, No contactar), registrar
  la actividad del piloto y cargar los positivos con origen y campaña. Sin borrar ni modificar lo de
  Crombie.
- **R1:** las toma Lara con su link de agenda; los mails van firmados por Toti.
- **Medición:** reporte mensual y resumen quincenal desde el 9/12, por carnada: cuentas, contactos,
  respuestas, R1, MQL, SQL; al mes 3, costo por MQL y SQL.
- **Calendario:** EE.UU. frena del 18/12 al 4/1; diciembre va por LinkedIn.

## 2. Cómo se arma en la plataforma

### 2.1 El cliente

| Qué | Dónde | Valor para Crombie |
|---|---|---|
| Combo de bots | Administración → Operación | «HubSpot y Apify, con CRM» (`hubspot_apify`), más `whatsapp` cuando haya número |
| Zona horaria | Administración → Operación | `America/Chicago` (las routines y el «día» de los cupos) |
| Quién aprueba | Administración → Operación | Crombie o Biguá, vale la primera decisión (`cliente_y_bigua`) |
| Empresa | Empresa | Nombre comercial, qué hace, dirección postal de Crombie LLC (CAN-SPAM), firma de Toti |
| No contactar | Empresa | Skylight, Finch, NFTYdoor, BriteCap, Homelight y los que sume Crombie |
| Cómo se documenta en el CRM | Empresa (paso «Conector de HubSpot» del alta) | Lo que defina Chula: propietario, propiedad de origen y de campaña, ciclo de vida, si hay negocio |
| Perfiles de LinkedIn | Administración → LinkedIn | `lara` y `toti`, los dos **sin nota** |
| Buzones | Canales → Correo | Las 10 casillas de `crombiedev.lat`, cuando terminen de calentar |
| Usuarios | Usuarios | Gabriel, Lara y Chula, para ver y aprobar en el panel |

### 2.2 Las campañas

Una campaña por carnada y por fuente: así se mide cada una por separado, y cada una dice qué
productor la alimenta.

| Campaña | Tipo | Fuente (productor) | Perfil | Correo | Interesados |
|---|---|---|---|---|---|
| **Lista de Lara** · credit unions | Lista del cliente | El archivo de Lara (lo carga el panel) | Lara | Cuando calienten los buzones | Lara, con su link |
| **Lenders · solución paquetizada** | Prospección | HubSpot, por el tag del segmento (`segmentador_hubspot`) | Lara | Ídem | Lara |
| **Tecnología para lenders · capacidad** | Prospección | Avisos de empleo de EE.UU. con Apify (`scraper_apify`) | Toti | Ídem | Lara |

Cada campaña lleva sus «Fuentes»: el origen, cómo se arman las cuentas con los nombres de Crombie
(«Empresas con la propiedad `sdr_segmento` = `lending`»; «actor X, búsqueda `loan origination
engineer`, EE.UU.») y las corridas de Apify por día. Una campaña sin buzones sale sólo por
LinkedIn: es lo de diciembre.

### 2.3 La cuenta de Grok

Una cuenta de Grok de Crombie, con los 7 bots del combo (los nombres y sus descripciones los da
`reglas_alta`, `33`), y los conectores:

| Conector | Con qué usuario | Lo usan |
|---|---|---|
| SDRBOT | Operador de Biguá, eligiendo Crombie | Todos |
| HubSpot | El usuario que da Crombie (no puede borrar ni exportar, F5) | `segmentador_hubspot` (lee), `documentador_crm` (escribe) |
| Apify | La cuenta de Biguá, con tope mensual | `scraper_apify` |
| ASCI | Usuario de ASCI para Crombie | `contactos_asci` |

Y el grupo «SDR · bots», por donde se despiertan al pasarse trabajo.

## 3. Un día de Crombie

Todo en hora de Chicago, de lunes a viernes. Las flechas punteadas son los despertares por el grupo
de Grok: si un bot deja trabajo, el siguiente no espera a su routine.

```
 6:00  segmentador_hubspot ──┐  lee el segmento de «Lenders»           (HubSpot, sólo lectura)
 6:00  scraper_apify ────────┤  corre el actor de avisos de EE.UU.     (Apify, con fuente_corrida)
       (archivo de Lara) ────┤  ya cargado: entra solo como candidata  (panel)
                             ▼
                   [ candidata ]  con señal, tesis y de dónde salió
                             │  ·····@contactos_asci
 7:30  contactos_asci ───────┤  elige a quién (CLO, CIO, operaciones de crédito), revela con ASCI
                             ▼
                [ con_contactos ]  personas con mail o LinkedIn y su rol de compra
                             │  ·····@redactor
 8:45  orquestador           │  mira las colas, despierta al que se quedó quieto, presenta aprobaciones
 9:15  redactor ─────────────┤  mail y textos de LinkedIn, un ángulo por persona
                             │  calibración: pide aprobación (Crombie o Biguá aprueban en el panel)
11:30  redactor              │  manda lo aprobado y carga en Dripify (perfil de la campaña, sin nota)
15:30  redactor              ▼
                  [ en_contacto ]
                             │
10/13/16/19  seguimiento     │  lee respuestas; positivo → respuesta aprobada, Lara en copia, link de agenda
WhatsApp     whatsapp        │  sólo a quien ya respondió con interés
18:00  documentador_crm      │  contacto, empresa y una nota por novedad en el HubSpot de Crombie
18:30  orquestador           ▼  resumen del día en su chat
```

El gateway pone las barandas en cada paso: cupo de cuentas por día de cada campaña en cada etapa,
tope de corridas de Apify, No contactar, bajas, buzón y links de la campaña, CAN-SPAM, freno
cruzado entre canales y aprobaciones.

## 4. Una cuenta, de punta a punta

1. **Producción.** `scraper_apify` registra la corrida en `fuente_corrida`, corre el actor y
   encuentra que *Acme Lending* publicó el 28/11 «Senior Integration Engineer – Loan Origination».
   La deja como candidata en «Tecnología para lenders», con la señal (el aviso, su URL), la tesis
   («integran su LOS con terceros: sumar capacidad en la vertical») y la fuente.
2. **Contactos.** `contactos_asci` la toma, busca en ASCI al VP de Engineering y a quien publicó,
   los revela, los guarda con su rol de compra y la deja con contactos. Si no hubiera nadie útil, la
   descarta con su motivo.
3. **Primer contacto.** `redactor` escribe la nota de LinkedIn (vacía: el perfil de Toti invita
   sin nota), los mensajes 1 y 2 y, si la campaña tiene buzones, el mail 1, todo con el ángulo de
   capacidad. Calibrando, pide una aprobación; Crombie la aprueba en el panel; a las 11:30 se manda
   y se carga en Dripify. La cuenta pasa a en contacto.
4. **Conversación.** El VP acepta la invitación (`linkedin.conexion`) y contesta el mensaje 1:
   «Contame más». `seguimiento` lo clasifica como positivo, escribe la respuesta (Lara en copia,
   su link de agenda) y pide aprobación. Aprobada, sale; el positivo queda derivado a Lara.
5. **CRM.** A las 18:00, `documentador_crm` busca al VP y a Acme en HubSpot, los crea si no están,
   y deja una nota: «02/12 · LinkedIn · invitación; 03/12 · LinkedIn · respondió: pide más
   información; 03/12 · positivo · derivado a Lara», con la campaña. Con lo que diga «Cómo se
   documenta en el CRM» (por ejemplo, propietaria Lara y ciclo de vida *lead*).
6. **Medición.** Cada paso quedó en el registro con su bot, su versión de reglas y el productor de
   la cuenta: el resumen por campaña sale de `registro_resumen`, y el de cada bot, de `etapa_paso`.

## 5. Quién hace qué

| Persona | Hace | Dónde |
|---|---|---|
| Operador de Biguá | Alta, campañas, aprobaciones, lo que el orquestador escala | Panel y chat del `orquestador` en Grok |
| Gabriel (Crombie) | Mira y aprueba mensajes | Panel (o el MCP del panel desde Claude) |
| Lara | Toma los positivos (en copia) y agenda las R1; su perfil de LinkedIn | Correo, su agenda, Dripify |
| Toti | Firma los mails; su perfil de LinkedIn | Buzones de `crombiedev.lat`, Dripify |
| Chula | Usuario de HubSpot para los bots y qué se documenta | HubSpot, «Cómo se documenta en el CRM» |

## 6. Lo pedido contra lo que hay

**Cubierto** = la plataforma lo hace hoy (con la configuración de §2). **A medias** = se puede, con
un rodeo o con una regla que falta. **Gap** = no está.

| # | Pedido (fuente) | Estado | Cómo, o qué falta |
|---|---|---|---|
| 1 | Cuentas de un segmento por tag en HubSpot (Biguá, 30/11) | Cubierto | `segmentador_hubspot`, con el criterio en las «Fuentes» de la campaña |
| 2 | Cuentas por avisos de empleo de EE.UU. con Apify (Biguá, 30/11) | Cubierto | `scraper_apify` y el tope por día de la campaña. Falta elegir el actor y su entrada |
| 3 | La lista de Lara, con estado y tamaño (F6) | Cubierto | Campaña «Lista del cliente»; las columnas sueltas viajan como `datos_del_cliente`. Falta probar con el archivo real |
| 4 | Contactos con ASCI (Biguá, 30/11) | A medias | `contactos_asci`. **Verificar la cobertura de ASCI en EE.UU.** (decisores y mails de credit unions); si no alcanza, «De dónde salen los contactos» permite sumar otra fuente |
| 5 | Dos perfiles de LinkedIn, sin nota, uno por segmento (F4, F6) | Cubierto | Perfil por campaña y `sin_nota` (migración `025`) |
| 6 | LinkedIn primero; campañas sin correo mientras calientan (F4) | Cubierto | Una campaña sin buzones sale sólo por LinkedIn |
| 7 | **Mail a quien aceptó la invitación** (F6) | **Gap** | El `redactor` manda el mail 1 el mismo día que la carga en LinkedIn. Llega `linkedin.conexion`, pero nadie programa el mail. Falta un ajuste de la campaña («el mail sale cuando acepta») y que el `redactor` lo siga con `registro_agenda` |
| 8 | Consultar HubSpot antes de contactar: clientes, negocios abiertos (F5) | **Gap** | El `segmentador_hubspot` lee su segmento, pero las cuentas de Apify y de la lista no se cruzan con HubSpot. Falta que alguien lo haga antes del primer contacto (propuesta: `contactos_asci`, con lectura de HubSpot, descarta con motivo) |
| 9 | No contactar puntual (F3, F4) | Cubierto | Lista de No contactar en Empresa; el gateway la hace cumplir |
| 10 | Registrar la actividad del piloto en HubSpot (F5) | Cubierto | `documentador_crm`, con «Cómo se documenta en el CRM» |
| 11 | Positivos con origen y campaña (F5) | Cubierto, falta definir | Lo hace el `documentador_crm` con lo que defina Chula (P1 de `32`) |
| 12 | **Ficha de R1**: señal, carnada, radiografía, stakeholders, guion (F2) | **Gap** | La derivación pone a Lara en copia, pero nadie arma la ficha. Propuesta: el `documentador_crm` la deja como nota en HubSpot al ver un positivo |
| 13 | Dos carnadas medidas por separado (F2) | Cubierto | Una campaña por carnada; `registro_resumen` por campaña |
| 14 | **Versiones de cada carnada** (F2, 25/11) | **Gap** | No hay variantes dentro de una campaña. Rodeo: duplicar la campaña por versión (se reparte el cupo). Falta un campo de variante en el envío y su conteo |
| 15 | **Health Check en dos tiempos** (F4) | **Gap** | La campaña no distingue lo que se ofrece en frío de lo que se ofrece en la conversación. Falta un campo «Qué se ofrece en la conversación» que sólo lee `seguimiento` |
| 16 | WhatsApp sólo para seguimiento (F2) | Cubierto | Bot `whatsapp`; el gateway no deja escribir en frío. Falta el número |
| 17 | R1 con Lara y su link (F3, F4) | Cubierto | «Quién toma a los interesados», su mail y el link de agenda, por campaña |
| 18 | Aprobación de Crombie y consulta en cualquier momento (F4, F6) | Cubierto | «Quién aprueba» y usuarios del cliente en el panel |
| 19 | CAN-SPAM y casillas de Toti (F3, F6) | Cubierto | Campaña con CAN-SPAM; dirección postal en Empresa |
| 20 | Horario de EE.UU. (F4) | Cubierto | Zona horaria del cliente (`America/Chicago`) |
| 21 | **Reporte mensual y quincenal con R1, MQL y SQL** (F2) | **Gap** | El registro no tiene R1, MQL ni SQL: los sabe Lara o HubSpot. Falta dónde se cargan (evento o lectura de HubSpot) y que el `orquestador` arme el resumen del período por campaña |
| 22 | Medir a cada bot (`34` §4) | A medias | Los datos están (`etapa_paso`, `corrida`, eventos); falta la vista «Bots» y su herramienta (B4) |
| 23 | **Retomar conversaciones**: export de LinkedIn de Lara y ex SalesDose (F3, F4, F6) | **Gap** | El tipo «Reactivación» no tiene de dónde sacar cuentas (la carga de archivos es sólo para «Lista del cliente»). Falta cargar ese historial por cuenta |
| 24 | Pausa del 18/12 al 4/1 (F4, F6) | Cubierto | Pausar las campañas |
| 25 | Señales del rubro de EE.UU.: NCUA, fusiones, normativas (F1, F2, F4) | A medias | Apify y HubSpot cubren el arranque; las demás señales necesitan un productor nuevo o que entren a ASCI (P5 de `32`) |

## 7. Lo que falta, en orden

**Antes de arrancar (diciembre, LinkedIn):**

1. Mergear `#48`, aplicar `028`, publicar las reglas y rearmar la cuenta de Grok de Crombie con
   `33` (los 7 bots, los conectores y el grupo).
2. Configurar las tres campañas de §2.2: las «Fuentes», el actor de Apify, el segmento de HubSpot y
   la carga del archivo de Lara.
3. **#8 Exclusiones contra HubSpot** antes del primer contacto: regla de `contactos_asci` (lee
   HubSpot) y su paso en la regla personalizada. Es lo que más riesgo tiene: escribirle a un cliente
   de Crombie.
4. Verificar **#4, ASCI en EE.UU.**, con una muestra de cuentas de la lista de Lara.

**Antes del correo (enero):**

5. **#7 Mail a quien aceptó:** un ajuste de la campaña y la regla del `redactor`.
6. **#15 Health Check en dos tiempos:** un campo de la campaña y la regla de `seguimiento`.

**Para la primera revisión quincenal (9/12) y el reporte mensual:**

7. **#21 R1, MQL y SQL:** decidir dónde se cargan (P4 de `32`) y el resumen del período.
8. **#12 Ficha de R1** en HubSpot.
9. **#14 Versiones de cada carnada.**
10. **#22 Vista «Bots»** (B4).

**Después:** #23 historial de conversaciones y #25 señales del rubro.

## 8. Preguntas para Crombie

Las de `32` §5 siguen abiertas; las que este recorrido vuelve urgentes:

- **P1 (Chula):** qué se escribe en HubSpot y con qué propiedades: eso es «Cómo se documenta en el
  CRM».
- **El tag del segmento:** cómo se llama la propiedad y qué valores tiene, uno por campaña.
- **El actor de Apify:** qué sitios de avisos y qué búsquedas.
- **P3:** qué campañas van por Lara y cuáles por Toti (§2.2 es una propuesta).
- **P4:** quién carga R1, MQL y SQL, y dónde.
