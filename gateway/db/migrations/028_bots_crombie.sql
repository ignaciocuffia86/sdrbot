-- Los cinco bots y sus reglas por cliente (docs/36).
--
-- Se simplifica: los bots deciden en Grok y el gateway guarda las credenciales, manda (correo y
-- Dripify), lleva el registro y sirve las reglas. Ningún cliente estaba en producción (01/12/2026),
-- así que no queda un camino de antes.
--
--   - Cinco bots: orquestador, prospector, enrichment, copywriter y followup (antes seguimiento).
--     Sin cola de trabajo con reservas y cupos (migración 027): se coordinan por la etapa de cada
--     cuenta en el registro y por el grupo «SDR · bots» de Grok.
--   - Las reglas de cada bot se escriben en el panel, por cliente, con historial (sdr.regla_doc).
--     Un cliente sin reglas propias lee las publicadas desde el repo.

-- ---------------------------------------------------------------- sin cola

drop table if exists sdr.trabajo_reserva;
drop table if exists sdr.etapa_paso;
drop table if exists sdr.fuente_corrida;

-- ---------------------------------------------------------------- los cinco bots

alter table sdr.cliente_config
  alter column bots_activos set default '{orquestador,prospector,enrichment,copywriter,followup}';
update sdr.cliente_config set bots_activos = '{orquestador,prospector,enrichment,copywriter,followup}', actualizado_at = now();
update sdr.despertador set bot = 'followup' where bot = 'seguimiento';

-- ---------------------------------------------------------------- reglas por cliente

-- Un documento por bot y tarea, en Markdown partido por «## » como los de playbooks/:
--   ('*', '*')        lo común a todos los bots
--   ('*', 'rutina')   el prompt de las routines
--   ('*', 'rutinas')  las routines de los bots (JSON, como playbooks/rutinas.json)
--   (bot, '*')        el rol del bot
--   (bot, tarea)      una tarea del bot
create table if not exists sdr.regla_doc (
  client_id       text not null references mailgw.client on delete cascade,
  bot             text not null check (bot = '*' or bot ~ '^[a-z][a-z0-9_]{1,30}$'),
  tarea           text not null check (tarea = '*' or tarea ~ '^[a-z][a-z0-9_]{1,40}$'),
  contenido       text not null check (char_length(contenido) between 1 and 60000),
  version         int not null default 1,
  actualizado_por text,
  actualizado_at  timestamptz not null default now(),
  primary key (client_id, bot, tarea)
);

create table if not exists sdr.regla_doc_historial (
  id         bigint generated always as identity primary key,
  client_id  text not null references mailgw.client on delete cascade,
  bot        text not null,
  tarea      text not null,
  version    int not null,
  contenido  text,           -- null: el documento se borró
  por        text,
  nota       text,
  at         timestamptz not null default now()
);
create index if not exists regla_doc_historial_doc on sdr.regla_doc_historial (client_id, bot, tarea, id desc);

alter table sdr.regla_doc           enable row level security;
alter table sdr.regla_doc_historial enable row level security;
grant select on sdr.regla_doc, sdr.regla_doc_historial to mailgw_app;
do $$
declare t text;
begin
  foreach t in array array['regla_doc', 'regla_doc_historial'] loop
    execute format('drop policy if exists por_cliente on sdr.%I', t);
    execute format('create policy por_cliente on sdr.%I for select to mailgw_app using (client_id = mailgw.current_client())', t);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on sdr.regla_doc, sdr.regla_doc_historial from anon, authenticated;
  end if;
end $$;
