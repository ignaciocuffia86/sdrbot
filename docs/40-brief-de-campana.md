# El brief de la campaña: ofertas, primer paso y guion

> Estado: **construido el 03/12/2026.** Una campaña puede vender más de una cosa. Lo que el cliente
> manda para armarla (presentaciones, one-pagers, un guion de secuencia, un playbook de ventas) no
> se le pasa crudo al redactor: se carga en fichas, lo aprueba el cliente y el gateway controla que
> los textos no se salgan de ahí.

## 1. Por qué

Los materiales de un cliente sirven para vender en una reunión, no para que un bot escriba en frío:

1. **Se contradicen.** El mismo caso aparece con «900 % growth» en una presentación y «10×
   coverage» en un one-pager. Con todo a la vista, el redactor elige cualquiera.
2. **Venden cosas distintas.** El guion abre con una oferta y la presentación con otra. Mezcladas
   dan un mail que ofrece todo.
3. **Traen cifras sin fuente** y afirmaciones que sólo valen a veces («nos conectamos hace poco por
   LinkedIn»).
4. **Un guion copiado es una plantilla**: todos los prospectos reciben el mismo mail con otro nombre.

## 2. Qué se carga

Todo en la campaña (`sdr.campana.ajustes`), plegado en «Más opciones» de su sección. Una campaña que
vende una sola cosa no carga nada de esto y sigue como hasta ahora, con su «Propuesta».

| Campo | Sección | Qué es |
|---|---|---|
| `ofertas` | Propuesta | Hasta 12 fichas: nombre, clave, problema que resuelve, qué hacemos, qué gana, a qué cargos les habla, cuándo usarla y una pregunta de entrada |
| `oferta_entrada` | Propuesta | La clave de la oferta que va cuando nada de la cuenta apunta a otra. **Con más de una oferta, hace falta para activar** |
| `brief_aprobacion` | Propuesta | Quién del cliente aprobó lo que dice la campaña, cuándo y por qué medio. Lo registra Biguá. **Con ofertas, hace falta para activar** |
| `datos_a_investigar` | Audiencia | Qué averiguar de cada cuenta para elegir la oferta y personalizar (qué core usa, qué búsquedas tiene abiertas) |
| `primer_paso` | Mensajes | Hasta 3 fichas de lo que se puede ofrecer antes de una reunión de venta (una demo, un assessment): nombre, qué incluye, condiciones y desde qué paso se ofrece |
| `guion` | Mensajes | Qué busca cada paso de la secuencia, en una o dos líneas |
| `vocabulario` | Mensajes | Términos del rubro y lo que no se dice |

Lo que ya existía sigue igual y se combina: «Casos y datos que se pueden citar» (`prueba_social`) es
la única versión de cada cifra; «Ejemplos de cómo escribimos» (`ejemplos_mensajes`, `37`) recibe los
textos de un guion del cliente, como referencia de tono.

`fichas` es un tipo de campo nuevo: una lista de objetos con sus campos, cada uno validado como un
campo común. En el panel es una tarjeta por ficha, con «Agregar» y «Quitar»; en el MCP del panel, un
arreglo de objetos.

## 3. Cómo llega de los archivos del cliente al brief

Desde Claude, con el MCP del panel (`campana_editar` o la ficha de `alta_cargar`): la persona adjunta
los materiales en el chat, Claude arma las fichas, **marca lo que se contradice o no tiene fuente en
vez de cargarlo**, y muestra la vista previa antes de guardar. El gateway no lee documentos ni tiene
un modelo propio. Lo mismo se puede cargar a mano en el panel.

El guion de un cliente se parte en dos: su arco va a `guion` (mail 1 plantea el problema, mail 2 trae
un dato del rubro, mail 3 ofrece el primer paso) y sus textos, a `ejemplos_mensajes`.

## 4. La aprobación del cliente

En un cliente operado, el cliente aprueba el brief por mail o en una reunión y Biguá lo registra en
`brief_aprobacion` («Lara Gómez, 05/12, por mail»). Si después cambia la propuesta, los casos, las
ofertas, la oferta de entrada, el primer paso, el guion o el vocabulario (`CAMPOS_DEL_BRIEF`), **la
aprobación se borra sola**, salvo que el mismo cambio registre una nueva. Sin aprobación, una campaña
con ofertas no se activa; si ya estaba activa, el redactor no guarda textos nuevos
(`brief_sin_aprobar`) hasta que se vuelva a registrar. Lo ya escrito y lo ya enviado no cambia. Una campaña duplicada copia el brief, no la aprobación.

## 5. Qué hace cada bot con esto

- **`senales`** busca los `datos_a_investigar` al investigar la cuenta y deja cada uno que encuentra
  como una señal de tipo `dato`, con su evidencia. El que no aparece no se guarda.
- **`redactor`** elige una oferta por persona (por su cargo, después por los datos de la cuenta; si
  nada apunta a una, la de entrada), escribe cada paso de cero siguiendo el guion, ofrece el primer
  paso recién desde el paso que dice su ficha y pasa la clave en `mensaje_guardar(oferta)`.
- **`correo`** puede ofrecer el primer paso al responder a un interesado.

Las instrucciones de uso de cada parte van en la sección de la campaña que leen los bots, antes de lo
que cargó el cliente (que va citado, como dato).

## 6. Lo que controla el gateway

En `mensaje_guardar`:

| Error | Cuándo |
|---|---|
| `brief_sin_aprobar` | La campaña tiene ofertas y no tiene la aprobación registrada |
| `falta_oferta` | La campaña tiene varias ofertas y el mensaje no dice cuál usa (con una sola, se toma esa) |
| `oferta_desconocida` | La oferta no es de la campaña |
| `oferta_distinta` | La persona ya tiene un texto en curso o enviado con otra oferta |
| `cifra_sin_respaldo` | El texto tiene un porcentaje, un múltiplo o un monto que no está en la propuesta, los casos, las ofertas, el primer paso, el guion, el vocabulario ni la descripción de Empresa |

El control de cifras vale para todas las campañas, tengan ofertas o no. Mira sólo cifras de
resultado («83 %», «10x», «USD 600M»): un plazo, una cantidad o un año no cuentan. La comparación
ignora espacios y mayúsculas.

Cada mensaje guarda su oferta (`sdr.mensaje.oferta`, migración 039) y la aprobación de calibración
la lleva en `datos.oferta`, para verla al aprobar.

## 7. Lo que no entra todavía

- **Métricas por oferta.** La columna está; falta abrir el desglose como se abre por carnada (`35` §8.4).
- **Una biblioteca en Empresa.** Las ofertas son de cada campaña; para reusarlas se duplica la campaña.
- **Control en la corrección del operador.** Si quien aprueba edita el texto, su versión no pasa por el control de cifras.
