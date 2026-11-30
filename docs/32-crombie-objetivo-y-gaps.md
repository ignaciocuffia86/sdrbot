# Crombie: lo que pide, lo que hay y lo que falta

Estado: **borrador del 30/11/2026** para definir el objetivo con Biguá. Compara lo que pidió
Crombie con lo que el SDR hace hoy (código y documentos del repo) y deja las preguntas abiertas.

## 1. Lo que pide Crombie

1. **Segmentación desde HubSpot:** una lista marcada con un parámetro, que el bot lee para armar
   las campañas.
2. **LinkedIn, correo y WhatsApp coordinados**, con trato humano entre los tres.
3. **Señales desde Apify:** avisos de empleo, datos de personas y novedades de la empresa.
4. **Copy personalizado por persona** según el objetivo de la campaña, con su contexto y casos.
5. **InMail de Sales Navigator** si Dripify no lo hace.
6. **Autonomía** en la gestión y avisos por correo.

## 2. Requisito por requisito

### 2.1 HubSpot como origen de las cuentas

| | |
|---|---|
| **Hay** | HubSpot sólo se **escribe**: cada positivo aprobado entra como contacto, empresa, nota y tarea (`gateway/src/sdr/crm.mjs`). Las lecturas son para no duplicar (buscar por email o dominio). Una campaña de tipo `lista` trabaja cuentas cargadas desde un Excel o pegadas en el chat (`27`), con su nota por cuenta, «No contactar», duplicados y deshacer |
| **Falta** | Leer listas o propiedades de HubSpot; vincular una lista a una campaña; refrescarla (cada carga hoy es un lote nuevo, `27` §8); el chequeo `crm.exclusiones` (cliente actual, deal abierto, alguien trabajándola), diseñado en `11` §7 y no construido |
| **Propuesta** | Una campaña de tipo `lista` con **origen HubSpot**: la lista (o el filtro por propiedad) se elige en la campaña y el gateway la lee y la carga por el mismo camino que el Excel, con refresco diario y sin pisar lo ya trabajado. Antes de escribirle a alguien, `crm.exclusiones`. Hace falta sumar el scope de listas a la app privada de HubSpot (`23` §13.2) |

**Definido el 30/11/2026 (P1):** el **parámetro de HubSpot define la segmentación**: su valor dice
a qué campaña va cada empresa. El copy y el objetivo de cada campaña los define **Biguá en el
SDR**, no el bot ni HubSpot. Por eso cada campaña del SDR guarda qué valor del parámetro le
corresponde (por ejemplo «propiedad `sdr_segmento` = `retail`»), y el gateway reparte lo que lee de
HubSpot según ese valor. Una empresa con un valor que ninguna campaña tiene queda sin asignar y se
avisa.

### 2.2 Multicanal coordinado

| | |
|---|---|
| **Hay** | Correo: secuencia fija de 3 mails con 4 días hábiles entre cada uno (`playbooks/prospector/diaria.md`). LinkedIn: Dripify con invitación con nota y 2 mensajes, escritos por persona y cargados el mismo día que el mail 1 (`20`). **Freno cruzado:** una respuesta por cualquier canal frena los demás (`store.mjs`, `dripify.mjs`, `correo.mjs`, `whatsapp.mjs`); la respuesta de otra persona de la cuenta la pausa. Tono común y el de cada campaña. WhatsApp por WhatsApp Web en el seat de Grok, con turnos, pausas y topes en el gateway (`22`) |
| **Falta** | Una **secuencia única por persona** con el canal elegido en cada paso: hoy son dos carriles en paralelo unidos sólo por el freno. Cadencia configurable por campaña (decidida en `21` como etapa D, no construida). **WhatsApp en frío:** el gateway lo rechaza (`whatsapp_contacto_frio`) por decisión (`21` §5): un número que escribe en frío se bloquea rápido y arrastra al del cliente; la API de Business exige plantillas y consentimiento |
| **Propuesta** | Un objeto **secuencia** en la campaña: pasos con canal, espera y condición («si aceptó la invitación», «si abrió y no respondió»), que el gateway hace cumplir igual que hoy el cupo. WhatsApp entra como paso **después** de una señal de interés (respondió, aceptó en LinkedIn, dejó su número) o si Crombie acepta el riesgo de frío con un número propio por campaña (pregunta P3) |

### 2.3 Señales desde Apify

| | |
|---|---|
| **Hay** | Las señales vienen de **ASCI**: avisos de empleo recientes y quién los publicó (`19`), con prioridad por aviso más nuevo, republicado o cantidad (`18` §3). Apify alimenta a ASCI de forma central; los bots no scrapean (`09`). La señal se guarda en la cuenta (`sdr.cuenta.senales`) y el mail la nombra en las primeras líneas |
| **Falta** | Novedades de la empresa, datos de personas y otras señales: sólo los avisos están conectados a las reglas. No hay ingesta genérica de señales ni código de Apify en el gateway. Fuera de LATAM, los actores de Apify por mercado están «a construir» (`02`, `15`) |
| **Propuesta** | Mantener a **ASCI como única puerta de señales** (para que todos los clientes las aprovechen y no haya scraping por cliente): sumar en ASCI los actores de Apify que pida Crombie (novedades, cambios de puesto, publicaciones de personas) y que las reglas del `prospector` sepan usar cada tipo, con peso por tipo en la campaña. Alternativa: una herramienta `senales_cargar` en el gateway para señales que Crombie u otro actor traigan por su cuenta (pregunta P4) |

### 2.4 Copy personalizado por campaña

| | |
|---|---|
| **Hay** | La campaña tiene propuesta, casos citables (`prueba_social`), ICP, roles, exclusiones, llamado a la acción, idioma, tono, objeciones, positivos y derivación (`ajustes.mjs`). Las reglas fijan cómo se escribe: una idea (señal y tesis), resultados sólo de casos cargados, 60 a 120 palabras, sin links. Un ángulo distinto para quien publicó el aviso y para quien decide. Calibración: 20 mensajes aprobados uno por uno al principio |
| **Falta** | Un campo de **objetivo o contexto** de la campaña aparte de la propuesta; ejemplos de mensajes que le gusten al cliente; largo y links configurables (hoy fijos) |
| **Propuesta** | Sumar a la campaña «Objetivo y contexto» (texto libre, lo que hoy Crombie quiere lograr y por qué ahora) y «Ejemplos» (2 o 3 mensajes modelo). Las reglas los usan como guía, no como plantilla |

### 2.5 InMail de Sales Navigator

| | |
|---|---|
| **Hay** | Dripify por API: invitación con nota y dos mensajes. `12` registra que Dripify tiene un tope de 25 InMails por día, lo que sugiere que su producto los manda **(verificar si su Open API los permite)** |
| **Falta** | Cualquier paso InMail; manejo de créditos y perfiles abiertos. Por decisión (`09`) no hay bot de LinkedIn con navegador |
| **Propuesta** | Si Dripify los manda dentro de la campaña esqueleto, sumar el paso InMail (por ejemplo a quien no aceptó la invitación en 7 días) con su texto por persona, igual que los mensajes. Si no, evaluar automatizar Sales Navigator por navegador, que contradice `09` y tiene riesgo de restricción de la cuenta (pregunta P5) |

### 2.6 Autonomía y avisos por correo

| | |
|---|---|
| **Hay** | Aprobaciones en el chat del `orquestador`, en el panel o desde Claude con el MCP del panel; quién aprueba (Biguá, cliente o ambos) se elige por cliente. Resumen diario en el chat del `orquestador`. Los positivos se derivan al cliente con copia en el mismo hilo (`26`) |
| **Falta** | **Ningún aviso por correo** del sistema: el notificador, el resumen diario por mail y la aprobación por mail del diseño v1 no se construyeron (`02`, `03`, `11` §8.3). No hay un remitente transaccional para avisos |
| **Propuesta** | Un **notificador** en el gateway por un proveedor transaccional (Resend o similar, sólo para avisos de Biguá, nunca para prospectar: `02`, `06`): resumen diario al cliente y a Biguá, aviso de positivo, aviso de algo trabado. Aprobar por mail con un enlace firmado de un solo uso que abre la aprobación en el panel (no «respondé OK», que es suplantable, `01`) |

## 3. Otros gaps del repo que afectan a Crombie

- **Campañas ICP sin señal** (`28`): sin avisos, hoy no hay a quién escribir. Etapas 1 a 3 pendientes.
- **Varios perfiles de LinkedIn por cliente** (`21` §6.1, etapa C2).
- **Una persona, una campaña** (`21`): una persona de la lista de HubSpot que ya esté en otra
  campaña no se toca.
- **Tablero del cliente** (`11` §8) y **borrar datos de prueba** desde el panel (`17` §9).
- **Rol `sdr_bot` de ASCI** con tope de créditos (`17` §9); se resuelve con `31` §3.2.
- **Los 9 buzones de Crombie tienen el mismo nombre** («Antonela Di Maggio») y la guía del alta pide
  que cada buzón sea de una persona real del equipo del cliente (`29`): confirmar que Antonela
  existe y acepta firmar, o repartir nombres.

## 4. Preguntas para definir el objetivo

- **P1 · Segmentación. Respondida:** el parámetro de HubSpot define a qué campaña va cada empresa;
  el copy y el objetivo de la campaña los define Biguá en el SDR (§2.1). Queda por saber el nombre
  de la propiedad y sus valores.
- **P2 · HubSpot.** ¿La lista es de empresas, de contactos o de ambas? ¿Es estática o dinámica
  (entran empresas nuevas solas)? ¿Hay que excluir clientes actuales y deals abiertos leyendo el
  mismo HubSpot? ¿Qué se escribe de vuelta además de los positivos (por ejemplo «contactado por
  SDR»)?
- **P3 · WhatsApp.** ¿Crombie quiere WhatsApp como primer contacto, sabiendo el riesgo de bloqueo, o
  alcanza con usarlo después de una señal de interés? ¿De qué número sale: uno de Crombie, uno por
  campaña, o el de Antonela?
- **P4 · Señales.** ¿Qué señales concretas (avisos de empleo, cambio de puesto, ronda de inversión,
  noticias, publicaciones de la persona)? ¿En qué mercados? ¿Crombie ya tiene actores de Apify o
  los arma Biguá dentro de ASCI?
- **P5 · InMail.** ¿Crombie tiene Sales Navigator? ¿Se acepta automatizarlo por navegador si Dripify
  no lo hace, con el riesgo de restricción de la cuenta?
- **P6 · Autonomía.** ¿Hasta dónde: aprobar uno por uno en la calibración y después dejar que el bot
  mande solo, o aprobar siempre? ¿Quién recibe los avisos por correo y cuáles (positivos, resumen
  diario, problemas)?
- **P7 · Secuencia.** ¿Cuál es la secuencia ideal de Crombie: orden de canales, esperas y qué pasa
  si acepta la invitación pero no responde?
- **P8 · Volumen y plazo.** ¿Cuántas cuentas por semana y para cuándo la primera campaña real?

## 5. Orden sugerido

| # | Qué | Por qué primero |
|---|---|---|
| 1 | Alta automatizada A1 a A3 (`31`) | Destraba el alta de Crombie y de los próximos |
| 2 | HubSpot como origen (2.1) y `crm.exclusiones` | Es la fuente de las cuentas de Crombie |
| 3 | Objetivo, contexto y ejemplos en la campaña (2.4) | Chico y mejora el copy desde el primer mail |
| 4 | Notificador por correo (2.6) | Autonomía sin vivir en el chat de Grok |
| 5 | Secuencia multicanal (2.2) | El cambio de diseño más grande; necesita P3 y P7 |
| 6 | Señales nuevas en ASCI (2.3) e InMail (2.5) | Dependen de P4, P5 y de verificar Dripify |
