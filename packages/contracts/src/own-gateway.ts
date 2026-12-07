// Tipos de nuestras enmiendas al gateway. Los tipos generados del contrato original no se tocan.
import type * as Upstream from './generated-gateway.js';
type MedicationBinding = { medicamento_paciente_id?: string | null };
// La alarma local de respaldo suena a los 30 s.
type FastBackup = { respaldo_segundos: 30 };
export type GatewayConfiguracionRecordatorio = Upstream.GatewayConfiguracionRecordatorio &
  MedicationBinding;
export type GatewayCrearRecordatorio = Upstream.GatewayCrearRecordatorio & MedicationBinding;
export type GatewayReemplazarRecordatorio = Upstream.GatewayReemplazarRecordatorio &
  MedicationBinding;
export type GatewayRecordatorio = Omit<Upstream.GatewayRecordatorio, 'respaldo_segundos'> &
  FastBackup &
  MedicationBinding;
export type GatewayRecordatorioEnvelope = Omit<
  Upstream.GatewayRecordatorioEnvelope,
  'recordatorio'
> & { recordatorio: GatewayRecordatorio };
export type GatewayAgenda = Omit<Upstream.GatewayAgenda, 'recordatorios' | 'politica'> & {
  recordatorios: GatewayRecordatorio[];
  politica: Omit<Upstream.GatewayAgenda['politica'], 'respaldo_segundos'> & FastBackup;
};
