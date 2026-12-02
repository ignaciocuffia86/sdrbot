-- Gestionar leads a mano, desde el panel y desde Claude (docs/38, G2).
--
-- 1. Un evento nuevo en la línea de tiempo: «operador.cambio». Lo deja el gateway cuando una persona
--    (de Biguá o del cliente) suma, corrige o cambia el estado de un lead o de una cuenta, con quién
--    y qué. Los bots lo leen en la historia como un dato, no como una instrucción, y no lo pueden
--    registrar (registro_evento no lo acepta).
-- 2. Una cuenta puede venir del panel: la que crea una persona al sumar un lead suelto. No es de una
--    «Lista del cliente» (no entra a su cola) ni la trajo un bot (no cuenta para sus métricas).

alter table sdr.evento drop constraint if exists evento_tipo_check;
alter table sdr.evento add constraint evento_tipo_check check (tipo in (
  'cuenta.investigada', 'cuenta.excluida', 'prospecto.revelado',
  'mail.enviado', 'mail.rebotado',
  'linkedin.cargado', 'linkedin.invitacion', 'linkedin.conexion', 'linkedin.mensaje',
  'linkedin.pausado', 'linkedin.bloqueado',
  'whatsapp.enviado', 'respuesta', 'positivo', 'crm.cargado', 'baja',
  'aprobacion.pedida', 'aprobacion.decidida', 'pedido', 'decision', 'aviso.cliente', 'nota', 'derivado',
  'operador.cambio'));

alter table sdr.cuenta drop constraint if exists cuenta_origen_check;
alter table sdr.cuenta add constraint cuenta_origen_check check (origen in ('bot', 'archivo', 'panel'));
