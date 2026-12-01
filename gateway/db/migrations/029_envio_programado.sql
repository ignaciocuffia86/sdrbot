-- Envíos repartidos en el día (entregabilidad).
--
-- Hasta acá cada mail salía en el momento en que el bot llamaba `enviar`: una tanda de 30 mails
-- nuevos salía en dos minutos desde el mismo buzón, que es lo que miran los filtros de spam. Desde
-- acá, `programar_envio` deja el mail en una cola de salida con su hora: el gateway lo reparte en la
-- ventana de envío del buzón (días hábiles, en su zona horaria), espaciado según su tope del día y
-- con una variación al azar, y el reloj (POST /cron/correo, cada 5 minutos) lo manda cuando llega su
-- hora, con los mismos controles de `enviar` en ese momento (si la persona respondió, se cancela).
--
-- Las respuestas (`responder`) siguen saliendo en el momento.

create table if not exists mailgw.envio_programado (
  id              uuid primary key default gen_random_uuid(),
  client_id       text not null references mailgw.client on delete cascade,
  account_id      uuid not null references mailgw.account on delete cascade,
  idempotency_key text not null,
  -- Los argumentos de `enviar`, tal cual (destinatarios, asunto, cuerpo, hilo, prospecto, aprobación).
  args            jsonb not null,
  enviar_at       timestamptz not null,
  estado          text not null default 'pendiente'
                  check (estado in ('pendiente', 'enviando', 'enviado', 'cancelado', 'error')),
  intentos        int not null default 0,
  error_code      text,
  error           text,
  resultado       jsonb,
  bot             text,
  creado_at       timestamptz not null default now(),
  actualizado_at  timestamptz not null default now(),
  unique (client_id, idempotency_key)
);
create index if not exists envio_programado_pendientes on mailgw.envio_programado (enviar_at) where estado = 'pendiente';
create index if not exists envio_programado_buzon on mailgw.envio_programado (account_id, enviar_at);

alter table mailgw.envio_programado enable row level security;
grant select, insert, update on mailgw.envio_programado to mailgw_app;
drop policy if exists por_cliente on mailgw.envio_programado;
create policy por_cliente on mailgw.envio_programado for all to mailgw_app
  using (client_id = mailgw.current_client()) with check (client_id = mailgw.current_client());

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on mailgw.envio_programado from anon, authenticated;
  end if;
end $$;
