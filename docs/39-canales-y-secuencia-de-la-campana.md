# Canales y secuencia de cada campaña

> Estado: **construido el 02/12/2026.** Cada campaña dice por qué canales sale y cómo es su
> secuencia: cuántos mails, cuánto se espera entre uno y otro, y cuánto se espera en LinkedIn antes
> de pasar a correo. En el panel se arma sobre un diagrama, como en las herramientas de prospección
> multicanal. Reemplaza a «Secuencia de canales» (`secuencia_canales`, `35` §5), sin compatibilidad
> (no hay nada productivo).

## 1. Por qué

Hasta acá los canales de una campaña salían de lo que tenía cargado: con buzones iba por correo, y
con un perfil de LinkedIn (o el «principal» del cliente, si no elegía ninguno) iba por LinkedIn. El
orden era un campo aparte, `secuencia_canales`, que sólo veía Biguá. Eso traía dos problemas:

1. **«Sólo correo» no se podía decir.** Una campaña sin perfil usaba el «principal»: si el cliente
   tenía LinkedIn, la campaña salía también por ahí.
2. **Nadie elegía los canales.** Había que saber que salían de los buzones y del perfil, y que el
   orden estaba en otro lado. Los mails (tres, cada cuatro días hábiles) estaban fijos en las
   reglas del bot de correo.

## 2. Los campos

Todos en la campaña, bloque «Canales y ritmo». En modo operado los cambia Biguá; en autogestión, el
cliente (`autogestion: true`, como el volumen y los buzones).

| Campo | Qué es | Valores |
|---|---|---|
| `canales` | Por dónde sale la campaña. **Hace falta para activarla** | `correo` (sólo correo), `linkedin` (sólo LinkedIn), `linkedin_luego_correo` (LinkedIn y, si no acepta o no responde, correo), `juntos` (los dos a la vez) |
| `mails_secuencia` | Cuántos mails tiene la secuencia de correo | 1 a 3; vacío, 3 |
| `dias_entre_mails` | Días hábiles entre un mail y el siguiente | 2 a 15; vacío, 4 |
| `dias_sin_aceptar` | Días desde la invitación para aceptarla | 3 a 30; vacío, 7 |
| `dias_sin_responder` | Días desde el mensaje 2 para responder por LinkedIn | 3 a 30; vacío, 7 |

Los buzones y el perfil de LinkedIn siguen siendo columnas de la campaña (`buzones`,
`dripify_perfil`). Lo que se pide para activarla depende de `canales`:

| Canales | Pide |
|---|---|
| `correo` | Al menos un buzón y el bot `correo` activo |
| `linkedin` | El bot `linkedin` activo (el perfil, si no se elige, es el principal) |
| `linkedin_luego_correo` | El bot `linkedin` y el bot `correo`. Sin buzones se puede activar: quien pasa a correo espera hasta que la campaña tenga uno (`35` §5.3, regla 6) |
| `juntos` | Al menos un buzón, y los bots `linkedin` y `correo` |

## 3. Qué hace el motor con cada uno

Una sola función decide por dónde se le escribe hoy a cada persona, `canalQueToca`
(`gateway/src/sdr/secuencia.mjs`). La consultan `mensaje_guardar`, `enviar`, `dripify_cargar` y
`trabajo_tomar` (el `canal_que_toca` que ve el redactor), así ninguna opina distinto.

- **`correo`:** a la persona le toca correo. `mensaje_guardar` con paso `linkedin` y
  `dripify_cargar` rechazan con `canal_no_toca` («la campaña sale sólo por correo»). El perfil
  principal no se usa.
- **`linkedin`:** le toca LinkedIn. Un mail rechaza con `canal_no_toca`. Cuando vence el plazo (no
  aceptó en `dias_sin_aceptar`, o aceptó y no respondió en `dias_sin_responder` desde el mensaje 2),
  el reloj la frena en Dripify y la deja «sin respuesta», con un nuevo intento a los 90 días: lo
  mismo que ya le pasaba a quien no tenía mail.
- **`linkedin_luego_correo`:** lo de `35` §5, sin cambios: un canal por vez, y el correo se libera
  sólo cuando Dripify confirmó la pausa.
- **`juntos`:** sin restricciones, cada canal hace lo suyo.

**La secuencia de correo la lleva el gateway.** Cuando sale el mail N de una persona, el gateway le
deja el próximo paso: si quedan mails, `proximo_paso: "mail N+1"` a `dias_entre_mails` días hábiles
(sábados y domingos no cuentan); después del último, estado `sin_respuesta` y un nuevo intento a los
90 días. Una respuesta lo corta, como siempre. `mensaje_guardar` rechaza un paso que la campaña no
tiene (`mail-3` en una de dos mails) con `paso_fuera_de_secuencia`. El bot de correo ya no deja el
próximo paso a mano (`playbooks/correo/envios.md`).

Lo que **no** se configura desde SDRBot, y el diagrama lo muestra como dato:

- Cuántos días pasan entre la conexión y el mensaje 2 de LinkedIn: es de la campaña de Dripify.
- Si la invitación va con nota: es del perfil de LinkedIn (`sin_nota`, en Administración → LinkedIn).
- El reintento de 90 días.

## 4. El diagrama del panel

En la campaña («Canales y ritmo») y en el paso «Canales y ritmo» del asistente, en lugar de los campos
sueltos:

1. **Cuatro tarjetas para elegir los canales**, cada una con su dibujo chico.
2. **El diagrama de la secuencia elegida**, de arriba hacia abajo:
   - cada **paso** es una caja con su canal (Invitación a conectar, Mensaje 1, Mensaje 2, Mail 1,
     Mail 2…), con lo que lo define (el perfil, la nota, el buzón del hilo);
   - cada **espera** es una pastilla entre dos pasos, con los días editables ahí mismo («⏱ 4 días
     hábiles»);
   - las **bifurcaciones** van en dos columnas: «Acepta» / «No acepta en 7 días», «Responde» /
     «No responde en 7 días»;
   - el **final** de cada rama: «Respondió: lo atiende el bot del canal» o «Sin respuesta: nuevo
     intento a los 90 días».
3. En la secuencia de correo, **«+ Agregar mail»** y **«Quitar»** en el último mail (de 1 a 3).
4. **Avisos sobre el dibujo**: «Falta elegir un buzón» en la caja del primer mail, «El bot de
   LinkedIn no está activo» en la invitación.

El diagrama escribe los mismos campos del formulario (`canales`, `mails_secuencia`,
`dias_entre_mails`, `dias_sin_aceptar`, `dias_sin_responder`) y se guarda con el botón de siempre:
el historial, la vista previa del MCP y los permisos son los de cualquier campo de la campaña. Sin
permiso para cambiarlo, el diagrama se ve igual, con los valores sin editar.

## 5. Desde Claude

Los cinco campos van por `campana_editar` y `campana_crear` (y por la ficha de `alta_cargar`), con
la vista previa de siempre. `campana_ver` y `campana_informe` devuelven `secuencia`: la secuencia
efectiva en palabras («LinkedIn: invitación; si acepta, mensaje 1 y mensaje 2; si no acepta en 7
días o no responde en 7, correo: 3 mails cada 4 días hábiles»), para que Claude la explique sin
tener que leer el código.

## 6. Lo que no cambia

- El tope de 15 mails por buzón y por día, la calibración y las aprobaciones.
- Una respuesta, una baja o un positivo cierran la secuencia por todos los canales.
- Los textos los escribe el redactor; `canal_que_toca` le dice cuál escribir.
