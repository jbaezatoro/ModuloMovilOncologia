import type { createEproRepository } from '../../data/sync/epro-repository';
import type { SessionSnapshot } from '../../services/session/http-session-types';
import { getCivilDateInTimeZone } from '../../services/forms/daily-form-context';

type Hub = Awaited<ReturnType<ReturnType<typeof createEproRepository>['hub']>>;

type Session = Pick<SessionSnapshot, 'state' | 'identity'>;

/**
 * El cuestionario solo se descarga con los términos aceptados y el tratamiento vinculado. Si el
 * servidor no pudo confirmar la vinculación, no se afirma que falte.
 */
function missingQuestionnaireReason(session: Session | null): string {
  if (session?.state === 'terms_pending')
    return 'Acepta los términos para recibir el cuestionario.';
  if (
    session?.state === 'clinical_incomplete' &&
    (session.identity?.clinicalStatus === 'missing' ||
      session.identity?.treatmentStatus === 'missing')
  )
    return 'Vincula tu tratamiento para recibir el cuestionario.';
  return 'Conéctate a internet para recibir el cuestionario.';
}

/** El seguimiento cuenta como hecho según su día original, sin importar si ya se envió o de qué asignación venía. */
export function eproHomeDescription(
  hub: Hub | null,
  now = new Date(),
  session: Session | null = null,
): string {
  if (!hub) return 'El seguimiento no está disponible en este momento.';
  const today = getCivilDateInTimeZone(now);
  if (hub.captures.some((capture) => capture.context.fechaSeguimiento === today))
    return 'Seguimiento de hoy guardado. Revisa su estado de envío en el historial.';
  if (hub.drafts.some((draft) => draft.context.fechaSeguimiento === today))
    return 'Tienes un seguimiento en curso para hoy.';
  if (hub.drafts.length > 0)
    return 'Puedes continuar un seguimiento anterior con su fecha original.';
  if (!hub.status?.completed_at) return missingQuestionnaireReason(session);
  if (!hub.current) return 'No hay un cuestionario disponible en este momento.';
  return 'Completa tu cuestionario diario de seguimiento.';
}
