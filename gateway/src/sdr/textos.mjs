// Lo que el gateway controla en un texto antes de guardarlo o cargarlo: lo mismo para quien lo
// escribe (mensaje_guardar) y para quien lo carga (dripify_cargar).

export const MENSAJE_MAX = 1000; // tope de un campo personalizado en Dripify

export const norm = (s) => String(s ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
export const marcadores = (s) => /\{\{|\}\}|\[(nombre|empresa|cargo|name|company)\]/i.test(s);

// Los textos de LinkedIn de una persona para un perfil (su cuenta de Dripify: sin_nota, nota_max).
// Devuelve { textos } con lo que se carga, o { error } con el motivo.
export function textosDeLinkedin(cuenta, it) {
  if (cuenta.sin_nota && norm(it.nota)) return { error: 'este perfil de LinkedIn invita sin nota: la nota va vacía y lo personal, en mensaje1' };
  const textos = cuenta.sin_nota ? { mensaje1: it.mensaje1, mensaje2: it.mensaje2 } : { nota: it.nota, mensaje1: it.mensaje1, mensaje2: it.mensaje2 };
  if (norm(it.nota).length > cuenta.nota_max) return { error: `la nota tiene ${norm(it.nota).length} caracteres y el tope es ${cuenta.nota_max}` };
  const largo = ['mensaje1', 'mensaje2'].find((k) => norm(textos[k]).length > MENSAJE_MAX);
  if (largo) return { error: `${largo} tiene más de ${MENSAJE_MAX} caracteres (tope de un campo de Dripify)` };
  const vacio = Object.keys(textos).find((k) => !norm(textos[k]));
  if (vacio) return { error: `falta ${vacio}` };
  const conMarcas = Object.keys(textos).find((k) => marcadores(textos[k]));
  if (conMarcas) return { error: `${conMarcas} tiene marcadores sin completar ({{…}} o [Nombre]): el texto va escrito entero` };
  return { textos };
}
