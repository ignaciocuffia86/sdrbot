import { hashToken } from './crypto.mjs';
import { findToken } from './store.mjs';
import { errors } from './errors.mjs';
import { usuarioBotDeToken, PERMISOS_BOT } from './panel/oauth.mjs';

export function bearerOf(req) {
  const raw = req.headers?.authorization ?? '';
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(raw));
  return m ? m[1] : null;
}

// Contexto de un pedido: de qué cliente es el token y qué permisos tiene. Todo lo demás
// (qué buzones ve) se filtra por clientId en la base. Dos credenciales: el token mgw_ que se
// genera en el panel, o el token OAuth del usuario bot del cliente (mgb_, docs/31 §3.1), con los
// permisos fijos de un bot. El token OAuth del panel (mgp_) no entra acá.
export async function authenticate(req) {
  const token = bearerOf(req);
  if (token?.startsWith('mgb_')) {
    const u = await usuarioBotDeToken(token);
    if (!u) throw errors.unauthorized();
    return { clientId: u.client_id, tokenId: null, tokenName: `oauth:${u.email}`, scopes: PERMISOS_BOT, oauth: { familia: u.familia, cliente: u.cliente_nombre } };
  }
  if (!token || !token.startsWith('mgw_') || token.length > 200) throw errors.unauthorized();
  const row = await findToken(hashToken(token));
  if (!row) throw errors.unauthorized();
  return { clientId: row.client_id, tokenId: row.id, tokenName: row.name, scopes: row.scopes };
}
