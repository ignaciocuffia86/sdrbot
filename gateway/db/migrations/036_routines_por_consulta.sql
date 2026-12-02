-- Routines por evento con consulta automática (docs/36).
--
-- 1. Una routine de las reglas (sdr.playbook_rutina) ya no dice «horario», «webhook» u
--    «horario_y_webhook»: tiene un horario (cron), eventos que la despiertan (con su franja,
--    `wakeAt` en Grok) o las dos cosas. Si tiene las dos, el horario es el principal (un barrido
--    diario) o el respaldo de los eventos. En Grok son dos routines: una por consulta y otra por
--    horario.
-- 2. Grok despierta a la routine por evento consultando la herramienta eventos_nuevos (sólo
--    lectura). Los despertadores por webhook se van: la tabla, sus marcas de aviso en el correo, en
--    las respuestas de LinkedIn y en las aprobaciones.
-- 3. sdr.rutina_consulta anota cuándo consultó cada routine por última vez: es lo que el panel
--    muestra y lo que comprueba el alta.
-- 4. La campaña guarda cuándo se activó: es el evento que despierta a quien trae sus cuentas.

-- ---------------------------------------------------------------- 1. las routines en las reglas

alter table sdr.playbook_rutina alter column cron drop not null;
alter table sdr.playbook_rutina add column if not exists eventos text[] not null default '{}';
alter table sdr.playbook_rutina add column if not exists franja text;
alter table sdr.playbook_rutina add column if not exists cron_es text;
alter table sdr.playbook_rutina drop column if exists disparo;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'playbook_rutina_disparo') then
    alter table sdr.playbook_rutina add constraint playbook_rutina_disparo check (
      (cron is not null or cardinality(eventos) > 0)
      and ((cardinality(eventos) > 0) = (franja is not null))
      and (cron_es is null or cron_es in ('principal', 'respaldo'))
      and ((cron is not null and cardinality(eventos) > 0) = (cron_es is not null)));
  end if;
end $$;

-- ---------------------------------------------------------------- 2. sin despertadores

drop table if exists sdr.despertador;

alter table sdr.correo drop column if exists avisado_at;
alter table sdr.correo drop column if exists avisos;
alter table sdr.linkedin_respuesta drop column if exists avisado_at;
alter table sdr.linkedin_respuesta drop column if exists avisos;
alter table sdr.aprobacion drop column if exists avisada_at;
alter table sdr.aprobacion drop column if exists avisos;

-- ---------------------------------------------------------------- 3. la última consulta

create table if not exists sdr.rutina_consulta (
  client_id  text not null references mailgw.client on delete cascade,
  bot        text not null check (bot ~ '^[a-z][a-z0-9_]{1,30}$'),
  tarea      text not null check (tarea ~ '^[a-z][a-z0-9_]{1,40}$'),
  primera_at timestamptz not null default now(),
  ultima_at  timestamptz not null default now(),
  items      int not null default 0,
  primary key (client_id, bot, tarea)
);

alter table sdr.rutina_consulta enable row level security;
grant select, insert, update on sdr.rutina_consulta to mailgw_app;

drop policy if exists por_cliente on sdr.rutina_consulta;
create policy por_cliente on sdr.rutina_consulta for all to mailgw_app
  using (client_id = mailgw.current_client()) with check (client_id = mailgw.current_client());

-- ---------------------------------------------------------------- 4. cuándo se activó la campaña

alter table sdr.campana add column if not exists activada_at timestamptz;
update sdr.campana set activada_at = actualizado_at where estado = 'activa' and activada_at is null;

create or replace function sdr.campana_activada() returns trigger language plpgsql as $$
begin
  if new.estado = 'activa' and (tg_op = 'INSERT' or old.estado is distinct from 'activa') then
    new.activada_at := now();
  end if;
  return new;
end $$;

drop trigger if exists campana_activada on sdr.campana;
create trigger campana_activada before insert or update of estado on sdr.campana
  for each row execute function sdr.campana_activada();
