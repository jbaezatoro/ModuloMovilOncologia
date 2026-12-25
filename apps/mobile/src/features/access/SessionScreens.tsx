import { View } from 'react-native';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { router, type Href } from 'expo-router';
import { cleanRut, formatRut, validateRut } from '../../utils/rut-chileno';
import { Screen } from '../../components/Screen';
import { DateTimePickerField } from '../../components/DateTimePickerField';
import { MascotHero } from '../../components/MascotAvatar';
import {
  BodyText,
  ChoiceChip,
  DetailRow,
  InfoCard,
  SectionTitle,
  VisualButton,
  VisualField,
} from '../../components/Visual';
import { useOptionalLocalData } from '../../providers/LocalDataProvider';
import { formatDate } from '../../data/local/repository';
import type { SessionSnapshot } from '../../services/session/http-session-types';
import { registerNativePush } from '../../services/session/native-session';
import { canUpload } from '../../services/session/response-checks';
import type { GatewaySesion } from '@quimiocare/contracts';
const empty: SessionSnapshot = {
  state: 'unconfigured',
  user: null,
  identity: null,
  stale: true,
  consent: null,
  terms: null,
  uploadAllowed: false,
  message: null,
  revision: 0,
};
const noop = () => () => {};
const getEmpty = () => empty;
export function useIdentity() {
  const data = useOptionalLocalData(),
    session = data?.identitySession ?? null;
  const snapshot = useSyncExternalStore(
    session?.subscribe ?? noop,
    session?.getSnapshot ?? getEmpty,
    getEmpty,
  );
  return { data, session, snapshot };
}
/**
 * Aviso en Inicio. Solo aparece cuando el paciente tiene que
 * hacer algo para que los envíos sigan, y el botón lleva a donde se arregla. No aparece en
 * estados que pasan solos (renovando la sesión), sin conexión (los envíos siguen solos al volver)
 * ni con el tratamiento sin vincular (Inicio ya tiene su propia tarjeta para eso).
 */
export function SessionNotice() {
  const { snapshot } = useIdentity();
  if (!snapshot.user) return null;
  const action: { label: string; route: Href } | null =
    snapshot.state === 'expired' || snapshot.state === 'access_denied'
      ? { label: 'Revisar sesión', route: '/perfil/sesion' }
      : snapshot.state === 'terms_pending'
        ? snapshot.consentRevokedAt
          ? { label: 'Privacidad y mis datos', route: '/perfil/privacidad' }
          : { label: 'Revisar términos', route: '/perfil/consentimientos' }
        : snapshot.state === 'profile_incomplete'
          ? { label: 'Completar mis datos', route: '/perfil/completar' }
          : null;
  if (!action) return null;
  return (
    <InfoCard>
      <BodyText>{snapshot.message ?? 'Revisa tu sesión para reanudar los envíos.'}</BodyText>
      <VisualButton label={action.label} secondary onPress={() => router.push(action.route)} />
    </InfoCard>
  );
}
export function IdentityScreen() {
  const { data, session, snapshot } = useIdentity(),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState<string | null>(null);
  async function refresh() {
    if (!session || busy) return;
    setBusy(true);
    try {
      await session.refreshIdentity();
      setFeedback('Sesión y permisos actualizados.');
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'No se pudo actualizar.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen mascotPose="explicacion" title="Sesión y permisos">
      <InfoCard>
        <SectionTitle>{snapshot.user?.name ?? 'Sin sesión configurada'}</SectionTitle>
        <BodyText>{snapshot.message ?? 'Consulta y administra tu sesión.'}</BodyText>
        <DetailRow
          label="Estado"
          value={
            {
              context_ready: 'Sesión verificada',
              no_identity: 'Sin sesión',
              authenticating: 'Iniciando sesión',
              reauthenticating: 'Comprobando sesión',
              renewing: 'Renovando sesión',
              expired: 'Necesitas volver a ingresar',
              access_denied: 'Acceso no autorizado',
              unconfigured: 'Servicio no disponible',
              closing: 'Cerrando sesión',
              profile_incomplete: 'Datos personales pendientes',
              terms_pending: 'Términos pendientes',
              clinical_incomplete: snapshot.stale
                ? 'Comprobando sesión'
                : 'Tratamiento sin vincular',
              service_unavailable: 'Servicio no disponible',
              preparing_storage: 'Preparando almacenamiento',
            }[snapshot.state]
          }
        />
        <DetailRow
          label="Datos de perfil"
          value={snapshot.stale ? 'Copia guardada · sin comprobar' : 'Información actualizada'}
        />
        <DetailRow
          label="Envíos clínicos"
          value={
            snapshot.uploadAllowed
              ? 'Consentimiento confirmado'
              : 'Pausados · registros guardados en este teléfono'
          }
        />
        {snapshot.identity ? (
          <DetailRow label="Última consulta" value={formatDate(snapshot.identity.fetchedAt)} />
        ) : null}
      </InfoCard>
      {feedback ? <BodyText>{feedback}</BodyText> : null}
      <VisualButton
        label="Actualizar sesión y permisos"
        disabled={!session || busy}
        onPress={() => void refresh()}
      />
      {snapshot.state === 'expired' ? (
        <VisualButton
          label="Volver a ingresar"
          onPress={() => {
            void data?.manager
              .authenticate()
              .catch((e) => setFeedback(e instanceof Error ? e.message : 'No se pudo acceder.'));
          }}
        />
      ) : null}
      {snapshot.state === 'profile_incomplete' ? (
        <VisualButton
          label="Completar mis datos"
          onPress={() => router.push('/perfil/completar')}
        />
      ) : null}
      <VisualButton
        label="Revisar consentimiento"
        secondary
        onPress={() => router.push('/perfil/consentimientos')}
      />
      <VisualButton
        label="Mis dispositivos"
        secondary
        onPress={() => router.push('/perfil/dispositivos')}
      />
    </Screen>
  );
}
export function OnlineConsentScreen() {
  const { session, snapshot } = useIdentity(),
    [busy, setBusy] = useState(false),
    [checking, setChecking] = useState(false),
    [feedback, setFeedback] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setChecking(true);
    try {
      if (session.getCurrentUser()) await session.refreshConsent();
      else await session.publicTerms();
      setFeedback(null);
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'No se pudo consultar el consentimiento.');
    } finally {
      setChecking(false);
      setBusy(false);
    }
  }, [session]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  async function accept() {
    if (!session || busy) return;
    setBusy(true);
    try {
      await session.acceptTerms();
      const identity = session.getSnapshot().identity;
      setFeedback(
        identity?.clinicalStatus === 'missing' || identity?.treatmentStatus === 'missing'
          ? 'Tu aceptación quedó confirmada. Falta vincular tu tratamiento: solicita tu código desde Perfil.'
          : 'Tu aceptación quedó confirmada.',
      );
      router.replace?.('/(tabs)');
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'No se pudo confirmar la aceptación.');
    } finally {
      setBusy(false);
    }
  }
  const term = snapshot.terms,
    current = snapshot.consent?.consentimiento_actual,
    // El servidor confirma que los términos están aceptados, aunque los envíos sigan pausados por
    // otra razón (por ejemplo, el tratamiento aún no está vinculado).
    // Si el paciente retiró su consentimiento en la app, eso manda sobre lo que diga el servidor.
    revokedHere = Boolean(snapshot.consentRevokedAt),
    accepted = !revokedHere && canUpload(snapshot.consent ?? null, term ?? null);
  return (
    <Screen mascotPose="lectura" title="Consentimientos">
      <BodyText>Revisa los términos vigentes y si tu aceptación está confirmada.</BodyText>
      {feedback ? (
        <InfoCard>
          <BodyText>{feedback}</BodyText>
        </InfoCard>
      ) : null}
      {!session ? (
        <InfoCard>
          <BodyText>
            No podemos consultar los términos ahora. Necesitas revisarlos y confirmar tu aceptación
            antes de enviar registros.
          </BodyText>
        </InfoCard>
      ) : null}
      {term ? (
        <InfoCard>
          <SectionTitle>{term.titulo}</SectionTitle>
          <DetailRow label="Versión" value={term.version} />
          <DetailRow label="Vigente desde" value={term.vigente_desde} />
          <BodyText>{term.texto_completo}</BodyText>
        </InfoCard>
      ) : (
        <BodyText>
          {busy ? 'Consultando términos…' : 'No hay términos disponibles en este momento.'}
        </BodyText>
      )}
      <InfoCard>
        <BodyText>
          {snapshot.uploadAllowed
            ? 'Consentimiento vigente confirmado.'
            : accepted
              ? 'Tu aceptación de los términos vigentes está confirmada. Los envíos se activarán cuando se vincule tu tratamiento.'
              : revokedHere
                ? 'Revocaste tu consentimiento desde esta app. Para reanudar los envíos, vuelve a aceptar los términos vigentes.'
                : current?.revocado
                  ? 'Tu aceptación anterior fue revocada. Necesitas aceptar los términos de nuevo.'
                  : 'Los envíos siguen pausados hasta confirmar tu aceptación de los términos vigentes. Necesitas conexión para hacerlo.'}
        </BodyText>
        {current ? <DetailRow label="Aceptado el" value={formatDate(current.otorgado_el)} /> : null}
        {accepted ? null : (
          <BodyText>
            Necesitas internet para aceptar. Tus registros guardados siguen disponibles sin
            conexión.
          </BodyText>
        )}
      </InfoCard>
      {term && snapshot.user && !snapshot.uploadAllowed && !accepted ? (
        <>
          {checking ? <BodyText>Comprobando los términos vigentes…</BodyText> : null}
          <VisualButton
            label="Acepto y autorizo el tratamiento de mis datos"
            disabled={busy || snapshot.stale}
            onPress={() => void accept()}
          />
        </>
      ) : null}
      <VisualButton
        label="Actualizar términos y estado"
        secondary
        disabled={!session || busy}
        onPress={() => void refresh()}
      />
    </Screen>
  );
}
export function CompleteProfileScreen() {
  const { session, snapshot } = useIdentity(),
    localData = useOptionalLocalData(),
    [rut, setRut] = useState(''),
    [phone, setPhone] = useState(''),
    [birth, setBirth] = useState(''),
    [sex, setSex] = useState(''),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [message, setMessage] = useState<string | null>(null);

  const existingProfile = snapshot.identity?.profile;

  useEffect(() => {
    if (!dirty && existingProfile) {
      if (existingProfile.rut) {
        setRut(formatRut(existingProfile.rut));
      }
      if (existingProfile.telefono) {
        const cleanDigits = existingProfile.telefono.replace(/^\+?569?/, '').replace(/\D/g, '');
        setPhone(cleanDigits.slice(0, 8));
      }
      if (existingProfile.fecha_nacimiento) {
        setBirth(existingProfile.fecha_nacimiento);
      }
      if (existingProfile.sexo) {
        setSex(existingProfile.sexo);
      }
    }
  }, [existingProfile, dirty]);

  const handleRutChange = (text: string) => {
    setDirty(true);
    setRut(formatRut(text));
    if (message) setMessage(null);
  };

  const handlePhoneChange = (text: string) => {
    setDirty(true);
    const digits = text.replace(/\D/g, '').slice(0, 8);
    setPhone(digits);
    if (message) setMessage(null);
  };

  const isRutValid = validateRut(rut);
  const showRutError = rut.length >= 8 && !isRutValid;

  async function save() {
    if (!session || busy) return;
    if (!validateRut(rut)) {
      setMessage('El RUT no es válido. Revisa los números y el dígito verificador.');
      return;
    }
    setBusy(true);
    try {
      const canonicalPhone = phone.trim() ? `+569${phone.trim()}` : null;
      const cleanedRut = cleanRut(rut);
      await session.completeProfile({
        rut: cleanedRut,
        telefono: canonicalPhone,
        fecha_nacimiento: birth || null,
        sexo: sex || null,
      });
      if (localData?.repository) {
        try {
          await localData.repository.saveProfile({
            nombre: existingProfile?.nombre || session.getCurrentUser()?.name || 'Paciente',
            email: existingProfile?.email ?? null,
            rut: cleanedRut,
          });
        } catch {
          // si no se puede guardar en caché, no importa
        }
      }
      setMessage('Tus datos quedaron confirmados.');
      const consentRequired = Boolean(session.getSnapshot().consent?.requiere_aceptacion);
      if (consentRequired) {
        router.replace('/acceso/consentimientos');
      } else {
        router.replace('/(tabs)');
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'No se pudieron guardar los datos.');
    } finally {
      setBusy(false);
    }
  }

  const SEX_OPTIONS = ['Femenino', 'Masculino', 'Prefiero no informar'] as const;

  return (
    <Screen>
      <MascotHero
        pose="apoyo"
        eyebrow="TU PERFIL"
        title="Datos personales"
        description="Completa o actualiza tus datos personales y de contacto."
        compact
      />
      {snapshot.identity?.profile ? (
        <InfoCard>
          <DetailRow
            label="Nombre"
            value={
              snapshot.identity.profile.nombre ?? snapshot.user?.name ?? 'Sin nombre informado'
            }
            layout="fit"
          />
          <DetailRow label="Correo" value={snapshot.identity.profile.email} layout="fit" />
        </InfoCard>
      ) : snapshot.user?.name ? (
        <BodyText>{snapshot.user.name}</BodyText>
      ) : null}

      <VisualField
        label="RUT"
        value={rut}
        onChangeText={handleRutChange}
        keyboardType="default"
        placeholder="Ej.: 12.345.678-9"
        helperText="Los puntos y el guion se agregan solos."
        errorText={
          showRutError
            ? 'El RUT no es válido. Revisa los números y el dígito verificador.'
            : undefined
        }
      />

      <VisualField
        label="Teléfono de contacto (+56 9)"
        value={phone}
        onChangeText={handlePhoneChange}
        keyboardType="phone-pad"
        maxLength={8}
        placeholder="Ej.: 87654321"
        helperText="Escribe solo los 8 dígitos que siguen a +56 9."
      />

      <DateTimePickerField
        mode="date"
        label="Fecha de nacimiento"
        value={birth || null}
        maximumDate={new Date().toLocaleDateString('en-CA')}
        onChange={(val) => {
          setDirty(true);
          setBirth(val);
        }}
        disabled={busy}
      />

      <SectionTitle>Sexo</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        {SEX_OPTIONS.map((option) => (
          <ChoiceChip
            key={option}
            label={option}
            selected={sex === option}
            disabled={busy}
            onPress={() => {
              setDirty(true);
              setSex(option);
            }}
          />
        ))}
      </View>

      {message ? (
        <BodyText style={{ color: isRutValid ? undefined : '#d32f2f' }}>{message}</BodyText>
      ) : null}

      <VisualButton
        label="Guardar y continuar"
        disabled={!session || busy || !isRutValid}
        onPress={() => void save()}
      />
    </Screen>
  );
}

export function DevicesScreen() {
  const { data, session } = useIdentity(),
    [items, setItems] = useState<GatewaySesion[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null),
    [pending, setPending] = useState(0);
  const load = useCallback(async () => {
    if (!data?.devices) return;
    setBusy(true);
    try {
      const page = await data.devices.list();
      setItems(page.items);
      setCursor(page.next_cursor);
      setPending(await data.devices.pendingCount());
      setMessage(null);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'No se pudieron consultar los dispositivos.');
    } finally {
      setBusy(false);
    }
  }, [data?.devices]);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(work: () => Promise<unknown>, reload = true) {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      if (reload) await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'La operación no se pudo confirmar.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen mascotPose="explicacion" title="Mis dispositivos">
      <BodyText>
        Quitar un teléfono desactiva sus próximos avisos cuando vuelva a conectarse. No cierra su
        sesión.
      </BodyText>
      {message ? (
        <InfoCard>
          <BodyText>{message}</BodyText>
        </InfoCard>
      ) : null}
      {pending ? (
        <BodyText>
          Hay {pending} teléfonos por quitar de esta cuenta. Aún no se ha confirmado.
        </BodyText>
      ) : null}
      <VisualButton
        label="Activar avisos en este teléfono"
        disabled={!data?.devices || busy}
        onPress={() => void act(() => registerNativePush(data!.devices!, { userInitiated: true }))}
      />
      <VisualButton
        label="Actualizar dispositivos"
        secondary
        disabled={!session || busy}
        onPress={() => void load()}
      />
      {pending ? (
        <VisualButton
          label="Reintentar quitar teléfonos"
          disabled={busy}
          onPress={() => void act(() => data!.devices!.reconcilePending())}
        />
      ) : null}
      {items.map((item) => (
        <InfoCard key={item.id}>
          <SectionTitle>{item.activa ? 'Teléfono conectado' : 'Teléfono quitado'}</SectionTitle>
          <DetailRow label="Agregado" value={formatDate(item.creado_en)} />
          <DetailRow label="Última conexión" value={formatDate(item.ultima_conexion)} />
          <DetailRow label="Recibe avisos" value={item.token_registrado ? 'Sí' : 'No'} />
          {item.activa ? (
            <VisualButton
              label="Quitar este teléfono"
              secondary
              disabled={busy}
              onPress={() => void act(() => data!.devices!.revoke(item.id))}
            />
          ) : null}
        </InfoCard>
      ))}
      {cursor ? (
        <VisualButton
          label="Ver más dispositivos"
          disabled={busy}
          onPress={() =>
            void act(async () => {
              const page = await data!.devices!.list(cursor);
              setItems((old) => [...old, ...page.items]);
              setCursor(page.next_cursor);
            }, false)
          }
        />
      ) : null}
    </Screen>
  );
}
