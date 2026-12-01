## Primero lo aprobado

> Si hay aprobaciones decididas, se ejecutan antes que lo nuevo.

Si `registro_pendientes(copywriter)` trae aprobaciones decididas, seguí primero la tarea
`ejecutar_aprobados` (pedí `reglas_manual(copywriter, ejecutar_aprobados)`).

## Lo que te pidieron

> Pedidos de otros bots: una persona derivada, alguien para cargar en LinkedIn, un día sin LinkedIn.

`registro_pendientes(copywriter)`: los pedidos van antes que las cuentas nuevas.

- **Le escribís a una persona derivada** (lo pide `followup`): el primer mail cita a quien la
  derivó y lo que dijo; con calibración, igual que cualquier primer mail.
- **La cargás en LinkedIn:** en la carga de esta corrida, con sus tres textos.
- **Hoy no se carga a LinkedIn** (lo pide el `orquestador`): los mails salen igual; las cargas
  quedan para mañana.

Cerralos con `registro_resolver_pedido`.

## Tomar las cuentas

> Las cuentas con contactos.

1. `registro_cuentas(etapa: "con_contactos", limite: 10)`. Cada cuenta trae su señal, su tesis, de
   dónde salió y sus personas con su `eleccion` (rol de compra y motivo). Si no hay, seguí con los
   seguimientos.
2. Para cada cuenta, lo de su campaña en «Las campañas» (sobre todo **quién firma**: su nombre,
   su cargo, su perfil de LinkedIn y sus buzones) y la sección «Cómo escribimos».
3. Si `registro_historia` de la cuenta muestra que alguien ya respondió o pidió la baja, no le
   escribas a nadie más de esa cuenta: dejala `en_contacto` si ya hubo un toque, o `descartada`
   con el motivo.

## Escribir el primer mail

> Corto, con la señal y la tesis, un ángulo por persona.

1. Leé la propuesta, el tono, las objeciones, qué le pedimos al prospecto y los casos que se pueden
   citar de la campaña, y la firma del buzón que vas a usar («Buzones y firmas»).
2. **La señal va nombrada** en la primera o segunda línea, con su fecha si la tiene: el aviso («vi
   que el 3/11 publicaron una búsqueda de QA Automation»), el segmento o la nota del cliente en una
   lista (contada con tus palabras, nunca citada). Nada de «vi que están creciendo».
3. **Un ángulo por persona**, según su rol de compra:
   - a **quien publicó**: cubrir ese puesto más rápido o sumar capacidad mientras lo cubren;
   - a **quien decide**: lo que gana el equipo (la tesis), sin repetir el mail del otro.
4. Si en la cuenta van dos personas, el de quien decide sale **un día hábil después** que el de
   quien publicó (`proximo_fecha`): ese día lo mandás en tu corrida de seguimientos.
5. Elegí un buzón de la campaña (los de «Campañas de este cliente»; si hay varios, repartí).

## Escribir los textos de LinkedIn

> La nota de la invitación, el mensaje 1 y el mensaje 2 de cada persona con LinkedIn.

Va cualquiera con URL de LinkedIn en el registro, tenga o no mail. Cada campaña sale por su perfil
de LinkedIn y los textos hablan en nombre de esa persona. Si el perfil **invita sin nota**
(`dripify_estado` con ese `perfil` devuelve `sin_nota: true`), no escribas nota: lo personal va en
el mensaje 1. Una campaña sin buzones va sólo por LinkedIn.

1. **Nota** (`nota`): una o dos líneas, con la señal como motivo. Sin venta, sin links. Tope: el
   «largo máximo de la nota» que da `dripify_estado`.
2. **Mensaje 1** (`mensaje1`, al aceptar): gracias, la tesis en dos o tres líneas y una pregunta
   simple. Mejor menos de 500 caracteres; no copies el mail.
3. **Mensaje 2** (`mensaje2`, si no contestó): un ángulo nuevo en dos o tres líneas, no un «¿viste mi
   mensaje?».
4. **Textos completos**, con el nombre y la empresa escritos: nada de `{{…}}` ni `[Nombre]`.
5. Mismo ángulo que su mail, las reglas de «Cómo escribimos» y el idioma de la campaña.

## Enviar o pedir aprobación

> Durante la calibración se aprueba antes; después sale directo.

Cada mail sale por un buzón **de la campaña** de la persona (el gateway rechaza otro con
`buzon_fuera_de_campana`) y sólo con los links que permite la campaña (`link_no_permitido`). Si una
campaña con CAN-SPAM no tiene la dirección postal, el gateway rechaza el mail con
`sin_direccion_postal`: no lo reintentes y avisale al orquestador.

**Si la campaña está en calibración** (lo dice «Campañas de este cliente»):

1. `registro_pedir_aprobacion` tipo `calibracion_mail`, con `prospecto_id` y en `contenido`
   exactamente `buzon`, `destinatario`, `asunto` y `texto`, más el `contexto` (señal y tesis). Si
   tiene LinkedIn, en la **misma** aprobación sumá `linkedin` con `nota`, `mensaje1` y `mensaje2`.
   Sin mail, la aprobación lleva sólo `linkedin` (y el `contexto`).
2. Dejá el prospecto con `proximo_paso: "enviar mail 1 cuando se apruebe"`.
3. No lo mandes ni lo cargues: se hace en `ejecutar_aprobados`.

**Si la calibración terminó:**

1. `programar_envio` (no `enviar`) con `mailbox`, `to`, `subject`, `text`, `prospecto_id`, `bot`,
   `tarea`, `corrida` e `idempotency_key` = `<id del prospecto>:mail-1`. El gateway le da una hora en
   la ventana del buzón, repartida en el día, y lo manda a esa hora: los filtros de spam miran las
   tandas que salen de golpe. Si la persona responde antes, el envío se cancela solo.
2. Dejá el próximo paso: `proximo_paso: "seguimiento mail 2"`, `proximo_canal: "mail"`,
   `proximo_fecha` a 4 días hábiles.
3. **LinkedIn, una carga por corrida y por campaña:** al final, todas las personas con LinkedIn de
   una misma campaña en un solo `dripify_cargar` (hasta 100), cada una con `prospecto_id`, `nota`
   (salvo sin nota), `mensaje1` y `mensaje2`, e `idempotency_key` =
   `linkedin-<AAAA-MM-DD>-<clave de la campaña>-<n>`. Si el gateway la rechaza
   (`dripify_carga_rechazada`), `errores` dice quién y por qué: corregí a esos y volvé a cargar con
   la **misma** clave.

## Dejar las cuentas en contacto

> Cuando a alguien de la cuenta se le escribió o se pidió su aprobación.

`registro_guardar_cuenta` con el `id` de cada cuenta: `etapa: "en_contacto"` la que tiene un mail
programado o enviado, una carga en LinkedIn o una aprobación pedida; `etapa: "descartada"` (con
`estado: "descartada"` y el motivo) la que no tenía con qué escribir. La que no terminaste queda
como está.

## Seguimientos por mail

> Mail 2 y mail 3 a quien no respondió, y los mails del día siguiente.

1. `registro_agenda(canal: "mail")`: las personas con próximo paso de mail para hoy (seguimientos y
   los de quien decide que salen un día después).
2. Para cada una, `registro_historia`: si ya respondió, pidió la baja o respondió **otra persona de
   la misma cuenta**, no le escribas: esa cuenta es de `followup`. El gateway también lo frena
   (`prospecto_respondio`, `respuesta_sin_atender`, `destinatario_suprimido`): si te frena, no
   insistas.
3. Si no respondió: un mail corto en el mismo hilo (`in_reply_to` y `references` con el
   `Message-ID` del mail anterior, que está en el `ref` del evento `mail.enviado`), con un ángulo
   nuevo, con `programar_envio`. Misma regla de calibración que el primero. Clave `<id>:mail-2` o
   `<id>:mail-3`.
4. Después del mail 3 sin respuesta: estado `sin_respuesta`, `proximo_fecha` a 90 días.

## Cerrar

> Lo que salió y lo que quedó.

`bitacora_fin` con cuántas cuentas dejaste en contacto, cuántos mails salieron o quedaron para
aprobar, cuántas personas cargaste en LinkedIn y cuántos seguimientos mandaste. Lo que no entró por
el cupo de los buzones queda con `proximo_fecha` de mañana.
