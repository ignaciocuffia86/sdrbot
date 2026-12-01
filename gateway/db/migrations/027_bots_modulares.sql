-- Bots modulares (docs/34, etapa B1): un bot por tarea, igual en todos los clientes.
--
-- El contexto entre bots viaja por el registro. Cada cuenta pasa por etapas:
--
--   candidata ──(contactos_*)──▶ con_contactos ──(redactor)──▶ en_contacto
--        └─────────────── descartada (con su motivo) ◀──────────────┘
--
-- Un productor (buscador_avisos, scraper_apify, segmentador_hubspot) deja la cuenta como candidata,
-- con su señal, su tesis y de dónde salió (fuente). Cada bot toma trabajo de su etapa con
-- trabajo_tomar, que lo reserva para su corrida un rato (trabajo_reserva): dos bots no toman lo
-- mismo y, si la corrida muere, la reserva vence y el ítem vuelve a la cola. trabajo_dejar lo pasa a
-- la etapa siguiente y deja el paso anotado (etapa_paso), que es lo que después mide a cada bot.
--
-- El documentador_crm trabaja personas, no cuentas: toma las que cambiaron desde la última vez que
-- las dejó en el CRM (prospecto.crm_documentado_at).
--
-- fuente_corrida: cada corrida de un actor de Apify que pide el scraper_apify, para contarlas contra
-- el tope por día de la campaña (sus «Fuentes»).
--
-- Una cuenta sin etapa sigue el camino de antes (el prospector, de punta a punta).

alter table sdr.cuenta add column if not exists etapa text;
alter table sdr.cuenta add column if not exists etapa_at timestamptz;
-- De dónde salió la candidata: { bot, detalle, ref }.
alter table sdr.cuenta add column if not exists fuente jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cuenta_etapa_valida') then
    alter table sdr.cuenta add constraint cuenta_etapa_valida
      check (etapa is null or etapa in ('candidata', 'con_contactos', 'en_contacto', 'descartada'));
  end if;
end $$;
create index if not exists cuenta_etapa on sdr.cuenta (client_id, campana_id, etapa)
  where etapa in ('candidata', 'con_contactos');

alter table sdr.prospecto add column if not exists crm_documentado_at timestamptz;

-- ---------------------------------------------------------------- reservas

create table if not exists sdr.trabajo_reserva (
  client_id  text not null references mailgw.client on delete cascade,
  tipo       text not null check (tipo in ('cuenta', 'prospecto')),
  item_id    uuid not null,
  etapa      text not null,
  bot        text not null,
  corrida    uuid,
  hasta      timestamptz not null,
  creado_at  timestamptz not null default now(),
  primary key (client_id, tipo, item_id)
);

-- ---------------------------------------------------------------- pasos de etapa

create table if not exists sdr.etapa_paso (
  id             bigint generated always as identity primary key,
  client_id      text not null references mailgw.client on delete cascade,
  cuenta_id      uuid,
  prospecto_id   uuid,
  campana_id     uuid,
  de             text,
  a              text not null,
  bot            text,
  corrida        uuid,
  version_reglas text,
  -- El bot que produjo la cuenta: con él se mide al productor por lo que logran los que siguen.
  productor      text,
  motivo         text,
  at             timestamptz not null default now(),
  foreign key (cuenta_id, client_id) references sdr.cuenta (id, client_id) on delete cascade,
  foreign key (prospecto_id, client_id) references sdr.prospecto (id, client_id) on delete cascade
);
create index if not exists etapa_paso_dia on sdr.etapa_paso (client_id, campana_id, a, at);

-- ---------------------------------------------------------------- corridas de las fuentes

create table if not exists sdr.fuente_corrida (
  id         uuid primary key default gen_random_uuid(),
  client_id  text not null references mailgw.client on delete cascade,
  campana_id uuid not null,
  fuente     text not null check (fuente in ('apify')),
  actor      text not null,
  entrada    jsonb not null default '{}'::jsonb,
  run_id     text,
  items      int check (items is null or items >= 0),
  bot        text,
  corrida    uuid,
  creado_at  timestamptz not null default now(),
  actualizado_at timestamptz not null default now(),
  foreign key (campana_id, client_id) references sdr.campana (id, client_id) on delete cascade
);
create index if not exists fuente_corrida_dia on sdr.fuente_corrida (client_id, campana_id, creado_at);

-- ---------------------------------------------------------------- seguridad

alter table sdr.trabajo_reserva enable row level security;
alter table sdr.etapa_paso      enable row level security;
alter table sdr.fuente_corrida  enable row level security;

grant select, insert, update, delete on sdr.trabajo_reserva to mailgw_app;
grant select, insert on sdr.etapa_paso to mailgw_app;
grant select, insert, update on sdr.fuente_corrida to mailgw_app;
grant select on sdr.trabajo_reserva, sdr.etapa_paso, sdr.fuente_corrida to mailgw_portal;
grant usage on all sequences in schema sdr to mailgw_app;

do $$
declare t text;
begin
  foreach t in array array['trabajo_reserva', 'etapa_paso', 'fuente_corrida'] loop
    execute format('drop policy if exists por_cliente on sdr.%I', t);
    execute format('create policy por_cliente on sdr.%I for all to mailgw_app
                      using (client_id = mailgw.current_client()) with check (client_id = mailgw.current_client())', t);
    execute format('drop policy if exists portal_por_cliente on sdr.%I', t);
    execute format('create policy portal_por_cliente on sdr.%I for select to mailgw_portal
                      using (client_id = mailgw.current_client())', t);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on sdr.trabajo_reserva, sdr.etapa_paso, sdr.fuente_corrida from anon, authenticated;
  end if;
end $$;
