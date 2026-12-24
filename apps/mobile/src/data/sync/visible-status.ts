export function clinicalStatusLabel(status: string | null): string {
  switch (status) {
    case 'pendiente':
    case 'enviando':
    case 'error_reintentable':
      return 'Guardado · Pendiente de envío';
    case 'pausado':
    case 'requiere_sesion':
      return 'Envío pausado · Guardado en este teléfono';
    case 'aceptado':
      return 'Enviado al equipo de salud';
    case 'rechazado':
    case 'conflicto':
      return 'No aceptado · Guardado en este teléfono';
    case 'conservado_local':
      return 'No enviado · Conservado solo en este teléfono';
    case 'enviado':
      return 'Enviado · Registro anterior';
    default:
      return 'Guardado en este dispositivo';
  }
}
