-- Los bots de Grok entran al MCP de los bots (/mcp) con OAuth (docs/31 §3.1, etapa A1).
--
-- Hasta acá cada cuenta de Grok usaba un token mgw_ pegado a mano en la cabecera del conector, que
-- vence a los 120 días. Desde acá, el alta crea un **usuario bot** del cliente (rol `bot`) y en Grok
-- se toca «Conectar» y se entra con ese usuario, como con ASCI. El token OAuth que sale de ahí sólo
-- sirve en /mcp, con los permisos que llevaba el token: read, draft, send y sdr (sin manage).
--
-- Un usuario bot no entra al panel (ni a la web ni al MCP del panel): el gateway lo rechaza al
-- ingresar y al leer la sesión. Lo crea Biguá, se activa con el enlace de siempre y se desconecta
-- desde «Conexiones» o desactivándolo.

do $$
begin
  alter table mailgw.admin_user drop constraint if exists admin_user_role_check;
  alter table mailgw.admin_user add constraint admin_user_role_check
    check (role in ('bigua_admin', 'client_admin', 'bot'));
  alter table mailgw.admin_user drop constraint if exists rol_y_cliente;
  alter table mailgw.admin_user add constraint rol_y_cliente check (
    (role = 'bigua_admin' and client_id is null) or (role in ('client_admin', 'bot') and client_id is not null));
end $$;
