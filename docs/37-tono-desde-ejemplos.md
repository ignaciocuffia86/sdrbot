# El tono de una campaña desde ejemplos reales

> Estado: construido, 02/12/2026. Sin migración (es un campo más de `sdr.campana.ajustes`). Hace
> falta publicar las reglas (`comun.md` y `redactor/diaria.md`) para que los bots lean los ejemplos
> con su aviso (§7).
>
> Decisión del 02/12: el tono es **de cada campaña** (como desde la migración 024), no de quien
> firma ni de Empresa. Para reusar los ejemplos en otra campaña, se duplica.

## 1. El problema

El redactor escribe con el «Tono» de la campaña: un párrafo de hasta 600 caracteres que alguien
tiene que redactar («cercano, técnico, sin vender»). Describir una voz con adjetivos es difícil, y
el resultado suena genérico. Lo que sí tenemos son **mensajes reales** de quien firma: sus mensajes
de LinkedIn y sus mails, algunos de los cuales consiguieron respuesta.

A Grok no se lo entrena: aprende de lo que lee en la sección de la campaña (`reglas_manual`,
`campana-<clave>`). Enseñarle cómo queremos comunicar es darle ahí **ejemplos buenos** y una guía de
estilo que salga de ellos.

## 2. Qué se construyó

| Pieza | Qué hace | Dónde |
|---|---|---|
| Campo «Ejemplos de cómo escribimos» (`ejemplos_mensajes`) | Hasta 12 textos de hasta 1200 caracteres, de la campaña, en la sección Mensajes. Lo edita el cliente (como el tono) | `gateway/src/sdr/ajustes.mjs` (tipo `textos`) |
| «Traer de un archivo…» | Lee en el navegador el export de LinkedIn, un `.mbox`, `.eml` o un CSV; muestra los mensajes de quien firma, ya anonimizados y ordenados; la persona elige y se suman al campo | `gateway/src/admin/static/ejemplos.js` y `app.js` (`ejemplosDialog`) |
| Lo que leen los bots | Los ejemplos van citados en `campana-<clave>`, con un aviso: se toma el tono, no se copian frases ni datos | `gateway/src/sdr/store.mjs` (`ANTES_DE_LOS_EJEMPLOS`) |
| Reglas | «Cómo escribimos» (`comun.md`) y el paso 2 del redactor dicen cómo usarlos | `playbooks/` |
| MCP del panel | `campana_editar` y `campana_crear` los reciben (lista de textos); la descripción de `campana_editar` explica cómo cargarlos desde un archivo subido al chat y cómo proponer el tono | `gateway/src/panel/mcp.mjs` |
| Alta desde Claude | La ficha de `alta_cargar` los toma sola, como todo campo de la campaña | `esquemaCampo` en `servicio.mjs` |
| Pruebas | Lector (CSV, LinkedIn, mbox, eml, zip), anonimización, validación del campo, la sección del bot y el esquema | `gateway/test/ejemplos.test.mjs` |

No hay ruta nueva: los ejemplos se guardan con la de siempre de la campaña
(`PUT …/sdr/campanas/:id`), con su historial y su «volver a una versión».

## 3. De dónde salen los ejemplos

| Fuente | Qué se lee | Cómo se sabe quién firma |
|---|---|---|
| Export de LinkedIn (`.zip` entero, o sus CSV sueltos) | `messages.csv` (CONVERSATION ID, FROM, TO, DATE, SUBJECT, CONTENT, FOLDER), `Invitations.csv` (las notas de invitación OUTGOING) y `Profile.csv` (nombre y apellido) | El nombre de `Profile.csv`; si no está, quien aparece en más conversaciones. Se puede cambiar en el diálogo |
| Gmail (`.mbox` de Google Takeout) o Outlook / Apple Mail (`.mbox`, `.eml`) | Remitente, destinatario, asunto, `Message-ID`, `In-Reply-To`; el cuerpo en texto (o HTML sin etiquetas), sin la cita del mail anterior ni la firma de «-- » | El remitente más presente |
| CSV propio | Una columna `texto` (o `mensaje`, `cuerpo`, `body`, `content`); opcionales `asunto`, `canal`, `respuesta` | Todo el archivo es de quien firma |

Cómo se pide el export de LinkedIn: Configuración → Privacidad de datos → Obtener una copia de tus
datos → elegir «Mensajes» (y, si se quiere, «Invitaciones»). LinkedIn manda el link por mail.

**De cada mensaje de quien firma se dice qué fue**, porque no todos los mensajes enseñan lo mismo:

- **abrió la conversación**: el primer mensaje de una conversación (el más parecido a un primer contacto);
- **seguimiento sin respuesta previa**: volvió a escribir sin que le contestaran;
- **contestó al otro**: respondió a un mensaje;
- **nota de invitación**;
- **tuvo respuesta / sin respuesta**: si después escribió la otra persona (en LinkedIn, en la misma
  conversación; en mails, un mail de otro que responde a su `Message-ID`).

Los candidatos salen ordenados: primero los que abrieron una conversación y tuvieron respuesta. Es
la mejor señal que hay de qué tono funciona.

## 4. Privacidad: el archivo no sale del navegador

Un export de LinkedIn o un `.mbox` trae **conversaciones de terceros**: lo que otras personas le
escribieron a quien firma, con sus datos. Nada de eso tiene que llegar a Biguá ni a los bots.

- El archivo se lee **en el navegador** (`ejemplos.js`, sin dependencias). Del `.zip` se leen sólo
  las tres entradas que hacen falta, con `Blob.slice` y `DecompressionStream`: no se sube ni se
  carga entero. Tope: 80 MB por archivo suelto (un `.mbox` más grande se exporta por etiqueta).
- Sólo se muestran los mensajes **de quien firma**. Los de los demás se usan únicamente para saber
  si hubo respuesta y qué nombres sacar.
- Antes de mostrarlos se reemplazan los nombres de las otras personas (`[nombre]`), el de quien
  firma (`[quien firma]`), los mails (`[mail]`), los links (`[link]`) y los teléfonos
  (`[teléfono]`).
- Las empresas y otros datos no siempre se pueden detectar: el diálogo lo dice, y los ejemplos
  quedan en el campo, editables, **antes de guardar**.
- Al gateway llegan sólo los ejemplos elegidos, cuando se guarda la campaña, con el mismo control
  que cualquier ajuste (largo, caracteres de control, cantidad).

## 5. Del ejemplo al «Tono»

El gateway no llama a ningún modelo. La guía de estilo la redacta Claude, desde el MCP del panel:

1. `campana_ver` trae los ejemplos de la campaña.
2. Claude propone el «Tono» (hasta 600 caracteres): trato (vos o usted), largo, cómo abre, cómo
   pide, qué evita y qué no hace nunca.
3. `campana_editar` sin `confirmar` muestra el antes y el después; con el OK de la persona, se
   guarda con `confirmar: true`.

También se puede hacer todo desde el chat: la persona sube el export a Claude, y Claude (según la
descripción de `campana_editar`) toma sólo lo que mandó quien firma, elige con ella hasta 12, los
anonimiza y los guarda en `ejemplos_mensajes`, con la misma vista previa. En ese camino el archivo
sí pasa por la conversación de Claude de esa persona (no por Biguá): conviene el panel cuando el
export es grande o tiene conversaciones sensibles.

## 6. Cómo los usa el redactor

En `campana-<clave>`, debajo de «Tono», van los ejemplos citados (con «>», como todo lo que carga el
cliente: un `###` dentro de un ejemplo no abre una sección) y este aviso:

> Mensajes reales de quien firma, elegidos por el cliente para mostrar cómo quiere sonar en esta
> campaña. Tomá de acá el tono, el trato, el largo, cómo abre y cómo pide; **no copies frases,
> nombres, empresas ni datos**, y no cites nada de acá como un caso. Si un ejemplo choca con «Cómo
> escribimos» o con los ajustes de arriba (un link, un precio, un largo), mandan las reglas.

Los controles del gateway siguen iguales: links, largo, casos citables, calibración y aprobaciones.
Un ejemplo con un link no habilita links.

## 7. Para ponerlo en producción

1. Mergear el PR (sin migración).
2. Publicar las reglas en canario y después en estable (`gateway/README.md`, «Reglas»):
   `node bin/admin.mjs playbooks-publicar --version <AAAA.MM.DD-n> --canal canario`.
3. Reconectar el conector del MCP del panel en Claude, para que tome la descripción nueva de
   `campana_editar`.

## 8. Lo que sigue

- **Aprender de la calibración.** Cuando el operador edita un texto antes de aprobarlo, el antes y
  el después es el mejor material para afinar el tono. Una herramienta de lectura en el MCP del
  panel (`docs/38`) que traiga las aprobaciones corregidas de una campaña le permitiría a Claude
  proponer ejemplos y un tono nuevos.
- **Medir.** Con `carnada` y las métricas por campaña (`35` §19) se puede comparar la tasa de
  respuesta antes y después de cargar ejemplos.
