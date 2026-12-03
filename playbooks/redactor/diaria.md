## Primero lo decidido

> Los textos rechazados con nota se reescriben antes que lo nuevo.

`registro_pendientes(redactor)`: los textos que el operador rechazó vuelven con su `decision_nota`.
Si dice qué cambiar, reescribí y guardá de nuevo con `mensaje_guardar`; si dice que no, dejá a la
persona `descartado` con el motivo.

## Tomar las cuentas

> Las cuentas con contactos, reservadas para esta corrida.

1. `trabajo_tomar(etapa: "con_contactos", cantidad: 10)`. Cada ítem trae la cuenta (señal, tesis,
   de dónde salió), sus personas con su `eleccion` y, por persona, `canal_que_toca`: por dónde
   arranca (`linkedin` o `mail`). Si no trae nada, el `aviso` dice por qué: seguí con «Correo
   cuando toca».
2. Para cada cuenta, leé la sección de su campaña (`campana-<clave>`) si no la leíste en esta
   corrida, y «Cómo escribimos»: la propuesta, la **carnada**, el tono y sus ejemplos, el idioma, las objeciones,
   qué le pedimos al prospecto y los casos que se pueden citar.
3. Si `registro_historia` de la cuenta muestra que alguien ya respondió o pidió la baja, no le
   escribas a nadie más de esa cuenta: descartala con el motivo.

## Qué mensaje va

> Lo dice la campaña: su carnada y a quién le habla.

- El ángulo sale de la **carnada** y la **propuesta** de la campaña de la persona, y de la señal y
  la tesis de su cuenta. Si la campaña distingue mensajes según el tipo de cuenta, usá el que
  corresponde a esta y no los mezcles.
- **Un ángulo por persona**, según su rol de compra: a quien tiene el problema hoy, lo que le
  resuelve; a quien decide, lo que gana el equipo. Sin repetir el texto del otro.
- **La señal va nombrada**, con su fecha si la tiene. Si la cuenta viene de una lista sin señal,
  el motivo es la tesis, contada con tus palabras: nunca cites la nota del cliente.
- Lo que la campaña reserva para cuando hay conversación (un diagnóstico, una oferta puntual) **no
  va en frío**.

## Campañas con ofertas

> Una oferta por persona, la misma en toda su secuencia.

Si la sección de la campaña trae «Ofertas», la campaña vende más de una cosa y vos elegís cuál va
para cada persona:

1. **Elegí una.** Primero por su cargo («A qué cargos les habla»), después por lo que hay de su
   cuenta: la señal, la tesis y los datos que dejó `senales` contra «Cuándo usarla». Si nada apunta
   a una, va la «Oferta de entrada». Dos personas de la misma cuenta pueden llevar ofertas
   distintas si sus cargos lo piden.
2. **No las mezcles.** Un mensaje habla de una oferta. El problema, lo que hacemos y lo que gana
   salen de su ficha, con tus palabras y para esa empresa; la «Pregunta de entrada» es una idea, no
   una frase para copiar.
3. **El guion manda en la intención.** Si la campaña trae «Guion de la secuencia», cada paso busca
   lo que dice ahí (plantear el problema, traer un dato del rubro, ofrecer el primer paso). El
   texto se escribe de cero cada vez: el guion no es una plantilla.
4. **El primer paso, cuando toca.** Lo de «Primer paso que se puede ofrecer» (una demo, un
   assessment) va recién desde el paso que dice su ficha, con lo que incluye y sus condiciones tal
   cual. Si no dice que es gratis, no lo digas. Si dice «sólo al responder a un interesado», no va
   en la secuencia.
5. **El vocabulario del rubro** («Vocabulario del rubro y lo que no se dice») se respeta siempre.
6. **Un dato que no está, no se supone.** Si el mensaje pedía nombrar un sistema o un proveedor de
   la cuenta y `senales` no lo encontró, escribí sin él.

## Textos de LinkedIn

> Para cada persona a la que le toca LinkedIn. Si el perfil invita sin nota, son dos.

Cada campaña sale por su perfil de LinkedIn y los textos hablan en nombre de esa persona.
`dripify_estado(perfil)` dice si el perfil **invita sin nota** (`sin_nota: true`) y el largo máximo
de la nota.

- **Nota** (sólo si el perfil invita con nota): una o dos líneas, con la señal como motivo. Sin
  venta, sin links.
- **Mensaje 1**, al aceptar: gracias, la tesis en dos o tres líneas y una pregunta simple. Menos de
  500 caracteres.
- **Mensaje 2**, si no contestó: un ángulo nuevo en dos o tres líneas. No un «¿viste mi mensaje?».
- Textos completos, con el nombre y la empresa escritos: nada de `{{…}}` ni `[Nombre]`.

## Correo cuando toca

> El mail 1 no se escribe junto con LinkedIn: se escribe cuando la persona pasa a correo.

1. **Personas a las que les toca correo de entrada** (`canal_que_toca: "mail"`: no tienen LinkedIn,
   o la campaña no arranca por LinkedIn): escribí el mail 1 en esta corrida.
2. **Las demás:** `registro_agenda(canal: "mail")` trae a quienes pasan hoy de LinkedIn a correo y
   a quienes les toca un seguimiento.
   - Cada ítem trae `toque_previo`: el perfil, las fechas y los textos que ya recibió por LinkedIn.
     Si hubo una invitación sin aceptar o mensajes sin respuesta, **usalo como contexto**: una
     mención breve y natural, sin reproche. No repitas lo que ya se le dijo.
   - Antes de escribir, `registro_historia`: si ya respondió, pidió la baja o respondió otra
     persona de la cuenta, no le escribas.
3. **Mail 1:** 60 a 120 palabras, asunto de 3 a 7 palabras, una sola idea, un pedido simple al
   final.
4. **Mail 2 y mail 3:** cortos, con un ángulo nuevo. Van en el mismo hilo: no les pongas asunto.
   Cuántos mails tiene la secuencia y cada cuántos días va cada uno lo dice la campaña («Canales y
   secuencia»): escribí el que `registro_agenda` trae como `proximo_paso` (`mail-2`, `mail-3`), no
   uno más.

## Guardar

> Un texto por persona y por paso. En calibración nace con su aprobación.

`mensaje_guardar` con `prospecto_id` y `paso`:

- `linkedin`: `linkedin` con `mensaje1` y `mensaje2` (y `nota`, sólo si el perfil invita con nota);
- `mail-1`: `asunto` y `texto`; `mail-2` y `mail-3`: `texto`;
- `oferta`: en una campaña con ofertas, la clave de la que elegiste, la misma en todos los pasos de
  esa persona.

Cuando el gateway no lo guarda:

| Error | Qué hacer |
|---|---|
| `falta_oferta`, `oferta_desconocida` | Pasá en `oferta` una de las claves de la campaña |
| `oferta_distinta` | Esa persona ya tiene textos con otra oferta: seguí con esa |
| `cifra_sin_respaldo` | El texto tiene un porcentaje, un múltiplo o un monto que la campaña no permite citar: sacalo o usá el de «Casos y datos que se pueden citar» tal cual |
| `brief_sin_aprobar` | Lo que dice la campaña espera la aprobación del cliente: liberá la cuenta y avisale al orquestador |

Si la campaña está en calibración, el texto queda `para_aprobar` y la aprobación se crea sola: no
la pidas aparte. Si no, queda `listo`. Si responde `mensaje_ya_guardado`, ese paso ya tiene un
texto en curso: no guardes otro. Si responde `canal_no_toca`, la campaña no sale por ese canal: no
lo intentes de nuevo. Si responde `canal_linkedin_activo`, a esa persona todavía no le
toca correo.

## Dejar la cuenta

> Con textos, o de vuelta a la cola.

`trabajo_dejar` con las cuentas de la corrida: `con_textos` las que tienen el primer texto guardado
de al menos una persona (si no, el gateway contesta `sin_textos`); `descartada` (con motivo) la que
no tenía con qué escribir; `liberar` la que no llegaste a terminar. A `en_contacto` la pasa el
gateway cuando sale el primer mensaje.

## Cerrar

> Lo que quedó escrito.

1. `bitacora_fin` con cuántos textos escribiste por canal, cuántos quedaron para aprobar y qué
   cuentas liberaste o descartaste.
2. Si dejaste textos `listo`, una línea en el grupo al bot del canal: «@linkedin: dejé 12 personas
   con textos en <campaña>», «@correo: dejé 5 mails en <campaña>». Si quedaron para aprobar, no
   escribas: los presenta el orquestador.
