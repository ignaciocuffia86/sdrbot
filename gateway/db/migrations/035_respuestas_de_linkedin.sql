-- Respuestas de LinkedIn (docs/35 §7, entrega 3).
--
-- 1. Capacidades de cada perfil de Dripify (D10): lo que su API hace de verdad, verificado contra la
--    cuenta real. Una clave que falta vale «sí»; en false, el gateway no usa esa parte de la API y el
--    bot linkedin la hace por la web de Dripify, en dos pasos.
--      campos_api        la API acepta los textos por persona al cargar
--      conversacion_api  la API devuelve el texto de los mensajes
--      responder_api     la API manda un mensaje en una conversación
--      pausar_api        la lista negra pausa a la persona
-- 2. Tope de personas cargadas por día y por perfil (§10). Vacío: sin tope.
-- 3. El texto de una respuesta puede venir del webhook, de la API o de lo que el bot leyó en la web.
-- 4. Un mensaje que el bot manda por la web queda autorizado antes y registrado después.

alter table sdr.dripify_cuenta add column if not exists capacidades jsonb not null default '{}'::jsonb;
alter table sdr.dripify_cuenta add column if not exists tope_carga_dia int check (tope_carga_dia is null or tope_carga_dia between 1 and 500);

alter table sdr.linkedin_respuesta add column if not exists texto_origen text
  check (texto_origen is null or texto_origen in ('webhook', 'api', 'bot_web'));
update sdr.linkedin_respuesta set texto_origen = origen where texto is not null and texto_origen is null;

alter table sdr.dripify_envio add column if not exists via text not null default 'api' check (via in ('api', 'web'));
alter table sdr.dripify_envio drop constraint if exists dripify_envio_estado_check;
alter table sdr.dripify_envio add constraint dripify_envio_estado_check check (estado in ('enviando', 'autorizado', 'ok', 'error'));
