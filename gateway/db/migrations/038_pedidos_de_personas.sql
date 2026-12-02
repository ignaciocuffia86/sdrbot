-- Hablarle a los bots desde el panel y desde Claude (docs/38, G3).
--
-- Un pedido entra en la misma cola que los pedidos entre bots, con su origen:
--   bot      lo pidió otro bot (registro_pedir);
--   aviso    lo dejó el gateway para contar algo que hizo una persona (un cliente que cambió sus
--            ajustes, aprobó desde el panel, sumó a No contactar…);
--   persona  se lo pidió una persona de Biguá o del cliente (pedido_crear): es un pedido del
--            operador, no una regla, y no saltea calibración, aprobaciones ni controles.
-- De una persona queda quién (su mail y su rol) y por dónde (el panel o Claude). Un pedido puede
-- ser sobre una cuenta, además de una persona o una campaña.

alter table sdr.pedido add column if not exists origen text not null default 'bot';
alter table sdr.pedido drop constraint if exists pedido_origen_check;
alter table sdr.pedido add constraint pedido_origen_check check (origen in ('bot', 'aviso', 'persona'));
update sdr.pedido set origen = 'aviso' where de_bot = 'panel' and origen = 'bot';

alter table sdr.pedido add column if not exists por_email text;
alter table sdr.pedido add column if not exists por_rol text;
alter table sdr.pedido add column if not exists via text;
alter table sdr.pedido drop constraint if exists pedido_persona_check;
alter table sdr.pedido add constraint pedido_persona_check check (
  origen <> 'persona'
  or (por_email is not null and por_rol in ('bigua', 'cliente') and via in ('panel', 'mcp_panel')));

alter table sdr.pedido add column if not exists cuenta_id uuid;
alter table sdr.pedido drop constraint if exists pedido_cuenta_fk;
alter table sdr.pedido add constraint pedido_cuenta_fk
  foreign key (cuenta_id, client_id) references sdr.cuenta (id, client_id) on delete cascade;
