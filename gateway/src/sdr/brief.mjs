// El brief de una campaña (docs/40): las ofertas entre las que elige el redactor y el control de
// que un texto no lleve una cifra que el cliente no aprobó.

import { CAMPOS_DEL_BRIEF } from './ajustes.mjs';

export const ofertasDe = (ajustes) => ajustes?.ofertas ?? [];

// La oferta que usa un mensaje: la que pasó el redactor o, si la campaña tiene una sola, esa.
// { clave } o { error, mensaje } cuando no se puede decidir.
export function ofertaDelMensaje(ajustes, pedida) {
  const ofertas = ofertasDe(ajustes);
  if (!ofertas.length) return { clave: null };
  const claves = ofertas.map((o) => o.clave);
  const clave = pedida ? String(pedida).trim().toLowerCase() : (ofertas.length === 1 ? claves[0] : null);
  if (!clave) return { error: 'falta_oferta', mensaje: `La campaña tiene varias ofertas: pasá «oferta» con la que elegiste para esta persona (${claves.join(', ')}).` };
  if (!claves.includes(clave)) return { error: 'oferta_desconocida', mensaje: `«${clave.slice(0, 40)}» no es una oferta de la campaña: son ${claves.join(', ')}.` };
  return { clave };
}

// Todo lo que el cliente aprobó que se puede decir: de acá salen las cifras citables.
function textoDe(v) {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textoDe).join('\n');
  if (v && typeof v === 'object') return Object.values(v).map(textoDe).join('\n');
  return '';
}
export const citable = (ajustes, empresa = {}) => [empresa.descripcion, ...CAMPOS_DEL_BRIEF.map((k) => ajustes?.[k])].map(textoDe).join('\n');

// Una cifra de resultado: un porcentaje, un múltiplo o un monto («83 %», «10x», «USD 600M», «$1.2 million»).
// Los plazos, las cantidades sueltas y los años no cuentan: «20 minutos», «3 mejoras», «2027».
// Sin cuantificadores anidados: se recorre el texto una vez (Vercel Security Review #39).
const CIFRA = /(?:(?:usd|us\$|eur|ars|[$€£])\s?\d[\d.,]{0,15}\s?(?:k|m|mm|bn|b|mil|millones|million|billion)?\b)|(?:\d[\d.,]{0,15}\s?(?:%|x\b|×|(?:k|m|mm|bn|mil|millones|million|billion)\b))/gi;
const MAX_TEXTO = 40000;
const normalizar = (t) => String(t).toLowerCase().replace(/×/g, 'x').replace(/us\$/g, 'usd').replace(/\s+/g, '')
  .replace(/[.,]+$/, '');
export function cifrasDe(texto) {
  const t = String(texto ?? '').slice(0, MAX_TEXTO);
  return [...new Set((t.match(CIFRA) ?? []).map((x) => x.trim().replace(/[.,]+$/, '')))];
}

// Las cifras de unos textos que no están en lo citable de la campaña.
export function cifrasSinRespaldo(textos, ajustes, empresa) {
  const permitidas = new Set(cifrasDe(citable(ajustes, empresa)).map(normalizar));
  return [...new Set(textos.flatMap(cifrasDe))].filter((x) => !permitidas.has(normalizar(x)));
}
