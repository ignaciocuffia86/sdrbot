-- Mensajes que escribe un bot y envía otro (docs/35 §6, entrega 2).
--
-- Con el equipo por canal, el redactor deja el texto de cada persona guardado (mensaje_guardar) y el
-- bot del canal (linkedin, correo) manda exactamente ese texto: no lo puede cambiar. En calibración,
-- el mensaje nace con su aprobación (la de siempre, calibracion_mail) y espera en «para_aprobar»; si
-- el operador lo corrige, sale la versión corregida.
--
-- La cuenta suma una etapa entre «con_contactos» y «en_contacto»:
--
--   con_contactos ──(redactor)──▶ con_textos ──(el gateway, cuando sale el primer mensaje)──▶ en_contacto
--
-- Nada de esto corre para un cliente con el equipo por etapa: su redactor escribe y manda, como hasta acá.

create table if not exists sdr.mensaje (
  id             uuid primary key default gen_random_uuid(),
  client_id      text not null references mailgw.client on delete cascade,
  campana_id     uuid not null,
  prospecto_id   uuid not null,
  canal          text not null check (canal in ('mail', 'linkedin')),
  -- El paso de la secuencia: los tres mails, o los textos de LinkedIn (van juntos en una carga).
  paso           text not null check (paso in ('mail-1', 'mail-2', 'mail-3', 'linkedin')),
  asunto         text check (asunto is null or length(asunto) <= 500),
  texto          text check (texto is null or length(texto) <= 20000),
  -- { mensaje1, mensaje2, nota? }: lo que va a los campos de la campaña de Dripify.
  linkedin       jsonb,
  estado         text not null default 'listo' check (estado in ('borrador', 'para_aprobar', 'listo', 'enviado', 'descartado')),
  aprobacion_id  uuid,
  -- El buzón por el que sale (el mismo para todo el hilo) y la referencia de lo enviado: el
  -- Message-ID del mail o la carga de Dripify.
  buzon          text,
  enviado_ref    text,
  enviado_at     timestamptz,
  enviado_por    text,
  descartado_motivo text,
  escrito_por    text,
  corrida        uuid,
  version_reglas text,
  creado_at      timestamptz not null default now(),
  actualizado_at timestamptz not null default now(),
  check ((canal = 'linkedin') = (paso = 'linkedin')),
  check (canal <> 'mail' or texto is not null),
  check (canal <> 'linkedin' or linkedin is not null),
  foreign key (prospecto_id, client_id) references sdr.prospecto (id, client_id) on delete cascade,
  foreign key (campana_id, client_id) references sdr.campana (id, client_id) on delete cascade
);
-- Un solo mensaje en curso por persona y paso.
create unique index if not exists mensaje_en_curso on sdr.mensaje (client_id, prospecto_id, paso)
  where estado in ('borrador', 'para_aprobar', 'listo');
create index if not exists mensaje_listos on sdr.mensaje (client_id, canal, creado_at) where estado = 'listo';
create index if not exists mensaje_de_aprobacion on sdr.mensaje (client_id, aprobacion_id) where aprobacion_id is not null;
create index if not exists mensaje_de_campana on sdr.mensaje (client_id, campana_id, creado_at desc);

-- ---------------------------------------------------------------- la etapa con_textos

alter table sdr.cuenta drop constraint if exists cuenta_etapa_valida;
alter table sdr.cuenta add constraint cuenta_etapa_valida
  check (etapa is null or etapa in ('candidata', 'con_contactos', 'con_textos', 'en_contacto', 'descartada'));

-- ---------------------------------------------------------------- seguridad

alter table sdr.mensaje enable row level security;
grant select, insert, update on sdr.mensaje to mailgw_app;
grant select on sdr.mensaje to mailgw_portal;

drop policy if exists por_cliente on sdr.mensaje;
create policy por_cliente on sdr.mensaje for all to mailgw_app
  using (client_id = mailgw.current_client()) with check (client_id = mailgw.current_client());
drop policy if exists portal_por_cliente on sdr.mensaje;
create policy portal_por_cliente on sdr.mensaje for select to mailgw_portal
  using (client_id = mailgw.current_client());

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on sdr.mensaje from anon, authenticated;
  end if;
end $$;
