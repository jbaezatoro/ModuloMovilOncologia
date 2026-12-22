import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { NavigationCard } from '../../components/NavigationCard';
import { Screen } from '../../components/Screen';
import { BodyText, InfoCard, SectionTitle, VisualButton } from '../../components/Visual';
import { formatDate } from '../../data/local/repository';
import { canUpload } from '../../services/session/response-checks';
import { useIdentity } from '../access/SessionScreens';

/**
 * Derechos del paciente sobre sus datos (Ley 21.719). Retirar el consentimiento
 * detiene los envíos desde este teléfono. Como el servidor clínico no tiene una forma de recibir ese
 * retiro, la pantalla pide avisar al equipo de salud. Para ver, corregir o borrar datos se usan las
 * pantallas que ya existen o se le pide al equipo de salud.
 */
export function PrivacyScreen() {
  const { session, snapshot } = useIdentity();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const revokedAt = snapshot.consentRevokedAt ?? null;
  // Solo se puede retirar un consentimiento que el servidor confirmó como aceptado.
  const consentInForce = canUpload(snapshot.consent ?? null, snapshot.terms ?? null);

  // Con la confirmación dentro de la tarjeta, dos toques sin querer bastaban
  // para retirar el consentimiento. Ahora se confirma en una ventana aparte, como «Cerrar sesión».
  function confirmRevoke() {
    if (!session || busy) return;
    Alert.alert(
      '¿Revocar tu consentimiento?',
      'Los envíos a tu equipo de salud se detendrán. Tus registros seguirán guardados en este teléfono y podrás seguir usando la app. Para que tu centro de salud también lo registre, avísale a tu equipo.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Revocar',
          style: 'destructive',
          onPress: () => {
            void revoke();
          },
        },
      ],
    );
  }

  async function revoke() {
    if (!session || busy) return;
    setBusy(true);
    try {
      await session.revokeConsent();
      setFeedback(null);
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'No se pudo revocar el consentimiento.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen mascotPose="lectura" title="Privacidad y mis datos">
      <BodyText>
        La Ley 21.719 de protección de datos personales te permite retirar el consentimiento que
        diste, conocer tus datos, corregirlos y pedir que se eliminen. Aquí te explicamos cómo
        hacerlo en QuimioCare.
      </BodyText>

      <InfoCard>
        <SectionTitle>Tu consentimiento</SectionTitle>
        {feedback ? <BodyText>{feedback}</BodyText> : null}
        {!snapshot.user ? (
          <BodyText>Inicia sesión para revisar o revocar tu consentimiento.</BodyText>
        ) : revokedAt ? (
          <>
            <BodyText>
              Revocaste tu consentimiento el {formatDate(revokedAt)}. Los envíos a tu equipo de
              salud están detenidos y tus registros siguen guardados en este teléfono.
            </BodyText>
            <BodyText>
              {snapshot.consentRevocationSent
                ? 'El servidor de QuimioCare ya registró tu revocación.'
                : 'El servidor de QuimioCare aún no confirma tu revocación. La app volverá a intentarlo cuando la uses con conexión.'}{' '}
              Avísale a tu equipo de salud para que tu centro también lo registre.
            </BodyText>
            <VisualButton
              label="Volver a aceptar los términos"
              secondary
              onPress={() => router.push('/perfil/consentimientos')}
            />
          </>
        ) : !consentInForce ? (
          <>
            <BodyText>
              Aún no has aceptado los términos vigentes, o no pudimos verificarlo porque no hay
              conexión. Revisa los términos para ver el estado de tu consentimiento.
            </BodyText>
            <VisualButton
              label="Revisar términos y consentimiento"
              secondary
              onPress={() => router.push('/perfil/consentimientos')}
            />
          </>
        ) : (
          <>
            <BodyText>
              Diste tu consentimiento para que QuimioCare envíe a tu equipo de salud los registros
              que guardas en la app. Puedes retirarlo cuando quieras.
            </BodyText>
            <VisualButton
              label="Revocar mi consentimiento"
              secondary
              disabled={!session || busy}
              onPress={confirmRevoke}
            />
          </>
        )}
      </InfoCard>

      <InfoCard>
        <SectionTitle>Acceso y copia de tus datos</SectionTitle>
        <BodyText>
          Puedes ver lo que guardaste y lo que ya se envió, y descargar un reporte en PDF o Excel
          para guardarlo o compartirlo.
        </BodyText>
        <NavigationCard
          title="Mis registros y envíos"
          icon="check-circle"
          href="/perfil/estado-envios"
          compact
        />
        <NavigationCard title="Reportes" icon="file-text" href="/vitales/reportes" compact />
      </InfoCard>

      <InfoCard>
        <SectionTitle>Corregir tus datos</SectionTitle>
        <BodyText>
          Tus datos personales los puedes actualizar tú. Para corregir información clínica, como tu
          tratamiento o un registro ya enviado, pídeselo a tu equipo de salud.
        </BodyText>
        <NavigationCard
          title="Actualizar mis datos"
          icon="edit-2"
          href="/perfil/completar"
          compact
        />
        <NavigationCard title="Mi equipo de salud" icon="users" href="/perfil/equipo" compact />
      </InfoCard>

      <InfoCard>
        <SectionTitle>Eliminar tus datos</SectionTitle>
        <BodyText>
          En este teléfono, desinstalar QuimioCare borra todos sus datos, porque la app no permite
          copias de seguridad. Antes de hacerlo, revisa en «Mis registros y envíos» que no queden
          registros pendientes. Las guías y reportes descargados también puedes borrarlos en
          «Almacenamiento y memoria».
        </BodyText>
        <BodyText>
          Para eliminar los datos que ya recibió tu centro de salud, pídeselo a tu equipo de salud.
        </BodyText>
        <NavigationCard
          title="Almacenamiento y memoria"
          icon="hard-drive"
          href="/perfil/almacenamiento"
          compact
        />
      </InfoCard>
    </Screen>
  );
}
