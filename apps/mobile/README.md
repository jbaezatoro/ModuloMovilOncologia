# @modulo-movil-oncologia/mobile

Aplicación Android **QuimioCare** para acompañar a pacientes en quimioterapia (protocolo de
demostración mFOLFOX6, cáncer de colon, eviQ 637). Está hecha con Expo SDK 58, React Native 0.88.2,
React 19 y TypeScript, y funciona sin conexión: guarda todo primero en el teléfono y sincroniza
cuando hay red.

La historia de cada incremento, con sus escenarios de aceptación de ese momento, está en
[docs/historial-incrementos.md](docs/historial-incrementos.md).

## Funcionalidades

| Funcionalidad           | Qué hace                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Acceso y consentimiento | Google con OAuth 2.0 + PKCE (Supabase), términos versionados y RUT.                                                                   |
| Signos vitales          | Registro validado (temperatura, presión, pulso, SatO2, dolor ENA obligatorio), historial por día y gráfico semanal.                   |
| Seguimiento ePRO        | Formularios versionados con preguntas condicionales, borradores locales y envío al servidor.                                          |
| Orientación de síntomas | Basada en la UKONS Triage Tool v3 (2024), prototipo académico: temperatura, problemas y grado; verde, ámbar, rojo o SAMU 131.         |
| Educación               | 42 infografías verificadas por SHA-256, 44 videos de YouTube y 4 podcasts (CUIDAQUIMIO).                                              |
| Reportes                | PDF (expo-print) y Excel (SheetJS) de 7, 30 o 90 días, cifrados en el teléfono. Identifican al paciente con nombre y RUT (ver abajo). |
| Recordatorios y agenda  | Recordatorios locales y agenda compartida con el gateway: push a la hora y respaldo local exacto 30 s después.                        |
| Medicamentos del día    | Confirmación de tomas (tomada u omitida) con historial de correcciones.                                                               |
| Asistente               | Consultas vía gateway, 15 s de límite, 2.000 caracteres, aviso permanente de que no reemplaza al equipo médico.                       |
| Perfil y preferencias   | Tratamiento, equipo tratante, código de vinculación, dispositivos, almacenamiento, 4 paletas accesibles y guía de ahorro de batería.  |
| Privacidad y mis datos  | Revocar el consentimiento (detiene los envíos y avisa al servidor) y cómo acceder, corregir o eliminar los datos (Ley 21.719).        |

## Arquitectura

```text
src/app/        Rutas de Expo Router (solo componen pantallas)
src/features/   Pantallas y lógica por funcionalidad
src/services/   Sesión, agenda, recordatorios, asistente, notificaciones, formularios
src/data/       local/ (SQLite, migraciones, repositorios), sync/ (PowerSync, cifrado), agenda/
src/providers/  LocalDataProvider (estado global) y sus hooks, contexto de paciente, tema
src/components/ Componentes visuales reutilizables
src/hooks/      Consultas reactivas y estado de recordatorios
```

Las dependencias van solo hacia abajo: `data/` no conoce React, por eso la lógica y SQLite se
prueban en Node.

- **Una base SQLite cifrada por cuenta y entorno** (`data/sync/native-runtime.ts`): la abre el SDK
  de PowerSync con SQLCipher y una clave AES-256 guardada en SecureStore. Ahí corren las 21
  migraciones locales (`data/local/migrations/001` a `021`) y viven las tablas del SDK, de modo
  que un registro clínico y su comando de subida se escriben en la misma transacción.
- **Sincronización:** PowerSync replica solo catálogos (`formulario`, `pregunta`,
  `contenido_educativo`). Los signos y respuestas ePRO se suben como comandos de solo inserción
  que `ClinicalConnector` envía con ACK durable e idempotencia por UUID.
- **Archivos cifrados** con AES-256-GCM y datos autenticados por cuenta (`native-cipher.ts`).
- **Contexto de paciente** (`providers/patient-context-manager.ts`): cada operación asíncrona se
  descarta si cambió la «época»; el cierre de sesión ocurre en dos fases (inmediata y drenaje).
- **Estado global** (`providers/LocalDataProvider.tsx`): compone hooks con una sola
  responsabilidad cada uno: `usePatientContext` (sesión y contexto), `useClinicalStore` (base
  cifrada y revisiones), `useAgendaRuntime` (agenda compartida), `useFormImport` (borradores
  antiguos), `useReminderReconciliation` (reprogramar avisos) y `useNotificationResponses`
  (avisos tocados o recibidos).
- **Agenda compartida** (`services/agenda`): intenciones locales, reglas del gateway y alarmas de
  respaldo exactas; el permiso de notificaciones se pide una vez por apertura o con un botón.
- **Alarmas exactas** (`modules/exact-alarm`, módulo nativo propio en Kotlin): la app declara solo
  `SCHEDULE_EXACT_ALARM`; una tarjeta pide «Alarmas y recordatorios» y, al concederlo, se
  reprograman todos los avisos.

## Modos y configuración

El modo se fija al compilar con `EXPO_PUBLIC_APP_ENV`. Los dos entran solo con Google + PKCE:

| Modo               | Uso                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `universidad-demo` | Despliegue de evaluación; es el APK que compila CI en cada push a `main`.                    |
| `production`       | Preparado en el código (exige HTTPS, emisor y clave pública); aún sin perfil de compilación. |

El modo `demo` (pacientes A y B elegidos sin Google) se retiró el 26-11-2026. Sin
`EXPO_PUBLIC_APP_ENV` la app usa `production` y, si faltan las direcciones, queda «sin configurar».
Las pruebas entran como un paciente real con un acceso de Google simulado
(`src/services/session/testing/fake-session-adapter.ts`).

Variables principales: `EXPO_PUBLIC_CLINICAL_URL`, `EXPO_PUBLIC_GATEWAY_URL`,
`EXPO_PUBLIC_POWERSYNC_URL`, `EXPO_PUBLIC_AUTH_URL`, `EXPO_PUBLIC_AUTH_ISSUER`,
`EXPO_PUBLIC_AUTH_AUDIENCE`, `EXPO_PUBLIC_AUTH_PUBLIC_KEY`, `EXPO_PUBLIC_AUTH_REDIRECT_URI`
(`quimiocare://acceso/oauth`) y `EXPO_PUBLIC_EXPO_PROJECT_ID`. El APK no contiene secretos: solo
direcciones públicas y la clave pública de verificación.

El manifiesto Android desactiva el respaldo automático (`allowBackup: false`) y el tráfico HTTP sin
cifrar (`plugins/withSecureNetwork.js`) en cualquier compilación.

## Ejecutar y compilar

Desde la raíz del repositorio, con las versiones de Node y pnpm fijadas:

```bash
pnpm install --frozen-lockfile
pnpm --filter @modulo-movil-oncologia/mobile start
pnpm --filter @modulo-movil-oncologia/mobile android
```

Para desarrollar contra el servidor de evaluación, define antes `EXPO_PUBLIC_APP_ENV=universidad-demo`
y las variables `EXPO_PUBLIC_*` de la sección anterior (las mismas que usa
`.github/workflows/build-apk.yml`).

El APK de entrega lo compila `.github/workflows/build-apk.yml` (`expo prebuild` y
`./gradlew assembleRelease`, `arm64-v8a` o universal). Se firma con una clave propia
(`plugins/withReleaseSigning.js`; ver el README de la raíz) y R8 reduce el código. Guarda el
`mapping.txt` de cada APK: sin él no se pueden leer los errores de Java de esa versión.

## Pruebas

```bash
pnpm check             # formato, lint y tipos de todo el monorepositorio
pnpm run test:local    # Vitest: lógica, SQLite real en Node, sincronización, triage, reportes
pnpm run test:ui       # Jest + React Native Testing Library: pantallas y accesibilidad
pnpm --filter @modulo-movil-oncologia/mobile run doctor
pnpm --filter @modulo-movil-oncologia/mobile run bundle:android
```

Al 22-12-2026: **1.093 pruebas Vitest** y **355 pruebas Jest**, todas en verde. Las de SQLite usan
una base real (`data/local/testing/sqlite-test-harness.ts`), no simulaciones.

Las pruebas de extremo a extremo en Android (7 flujos de Maestro) están en [e2e/](e2e/README.md);
se corren a mano con un teléfono conectado, no en CI. `pnpm run test:e2e` corre los 6 que no guardan
datos; el 07 guarda un signo vital sintético y lo envía, y se corre aparte con
`pnpm run test:e2e:envio`.

## Verificación en dispositivo

El 13 y 17-11-2026 se ejecutaron 13 pruebas en un Redmi 13C 5G (Android 14, HyperOS 1.0) por
adb: permisos, alarmas exactas, avisos con la app cerrada, tras reinicio, en reposo profundo, con
ahorro de batería y sin red, tiempo de apertura del PDF (máximo 1,23 s, RNF-06 < 3 s), TalkBack y
letra máxima. Los hallazgos se corrigieron en los PR #28 a #34 y se verificaron de nuevo en el
teléfono. El detalle está en el Anexo C del informe.

Del 24 al 26-11-2026 se ejecutó en el mismo teléfono un segundo lote, R01 a R15, sobre las
correcciones de los PR #36 a #49: cola de sincronización, código sin conexión, cierre de sesión,
push tras cambiar de cuenta, operador del simulador, cambio de día a medianoche, renovación de
sesión, agenda, visor PDF, identificación en reportes y un recorrido general. Las 15 terminaron
con éxito, con sus límites escritos en el Anexo C. Los hallazgos y la limpieza final se
resolvieron en los PR #50 a #60.

El 03-12-2026 se probaron en el mismo teléfono las correcciones de las observaciones del profesor
guía y de la auditoría de código (PR #84 a #100): alarmas exactas sin `USE_EXACT_ALARM` (el respaldo
local sonó a la hora exacta en modo avión), gráfico de temperatura con el umbral de 37,5 °C,
tiempo de la orientación UKONS v3 (153 a 198 ms, RNF-02), renovación de sesión fallida sin cerrar la
sesión local (RNF-05), revocación del consentimiento y aviso de sesión en Inicio.

RNF-05 (cambio de paciente en menos de 1 s) se midió con video a 60 cuadros/s en 5 cierres de
sesión: la pantalla de acceso queda visible en 0,40 a 0,43 s. El drenaje posterior (cancelar avisos
y cerrar la base) sigue en segundo plano con el aviso «Cerrando la sesión anterior».

El 22-12-2026 se probó el APK 1.0.0, con firma propia y R8, en el mismo teléfono: ingreso con Google,
envío de signos y del seguimiento diario, push con la app cerrada, reportes PDF y Excel, infografía
sin conexión, orientación, asistente, video en pantalla completa y revocación con reanudación de los
envíos. El registro de la revocación en el servidor y el paso a los términos 3.1 se probaron con una
variante de la app conectada a un simulador local.

## Identificación en los reportes

Decisión del 24-11-2026, que reemplaza la anterior de omitir nombre y RUT. El PDF, el Excel y su
lectura accesible siguen la misma política (`src/features/reports/report-privacy.ts`):

- **Incluyen** el nombre y el RUT del paciente. Si falta el RUT, dicen «No informado».
- **Nunca incluyen** el correo, el código de vinculación ni los identificadores internos del
  tratamiento.
- **Antes de compartir**, la app avisa: «Este reporte incluye tu nombre y RUT. Compártelo solo con
  tu equipo de salud.» Cancelar no comparte nada (`src/features/reports/share-notice.ts`).

Por qué: el reporte existe para que el paciente lo entregue a su equipo tratante, que necesita
archivarlo en la ficha correcta. Sin nombre ni RUT habría que identificarlo a mano, y con varios
pacientes en el mismo tratamiento eso facilita confundirlos. El archivo se guarda cifrado y solo
sale del teléfono cuando el paciente pulsa «Compartir», así que entregar sus propios datos a su
médico es decisión suya. El riesgo que queda es que, una vez enviado (por ejemplo, por WhatsApp o
correo), el archivo queda fuera del control de la app; por eso el aviso previo.

## Limitaciones conocidas

- La orientación de síntomas aplica UKONS v3 adaptada al paciente con las decisiones D1 a D6
  aprobadas por el enfermero guía (01-12-2026); no se validó con pacientes reales y no avisa a
  ningún profesional. No consta una licencia escrita de UKONS: es un prototipo académico.
- Las reglas de PowerSync autorizan con `auth.user_id()` contra `qc_demo_paciente`, la tabla de
  pacientes del simulador; antes de cualquier uso real hay que reescribirlas contra el módulo
  clínico (`infra/universidad/powersync/sync-config.yaml`).
- La revocación del consentimiento se guarda en el teléfono y se avisa al servidor con C-18, una
  operación propia que el contrato clínico RC3.2 no tiene. Si el aviso falla, la app lo reintenta
  cuando vuelve a consultar el consentimiento. El paciente igual debe avisar a su equipo.
- La retención de datos clínicos de 90 días está implementada pero desactivada
  (`CLINICAL_RETENTION_ENABLED`). Activarla borra datos del teléfono y habría que probarla aparte;
  con datos sintéticos no hace falta (decisión del 26-11-2026).
- Las 42 guías educativas (76,6 MB por paciente) se descargan también con datos móviles. A
  propósito no se limita a Wi-Fi: las guías de signos de alarma deben estar disponibles sin depender
  de una red Wi-Fi.
- Durante cada despliegue del servidor la ruta pública responde 503 unos segundos.
  Es normal con un solo servidor; la app guarda todo en el teléfono y reintenta (pruebas R02 y
  R14). Evitarlo exigiría duplicar los servicios.
- El APK se instala a mano. La 1.0.0 cambió a una firma propia, así que no se instala encima de la
  0.1.0: hay que desinstalarla, y se pierden los datos del teléfono que no se hayan enviado.
- La app solo entra con Google: el modo de demostración con cuentas A y B se retiró el 26-11-2026.
- No hay certificate pinning (el certificado del dominio lo administra la universidad).
- Solo Android.
- La agenda, los avisos, los formularios diarios y el gateway usan siempre la hora de Chile
  continental (`America/Santiago`), no la zona del teléfono. En Magallanes (`America/Punta_Arenas`,
  que no cambia de hora en invierno) los avisos y el cambio de día quedan una hora desfasados
  mientras rige el horario de invierno, y en Isla de Pascua (`Pacific/Easter`) quedan dos horas
  desfasados todo el año. Corregirlo exige que el contrato de agenda acepte otras zonas
  horarias, porque el gateway hoy rechaza cualquier valor distinto de `America/Santiago`.
