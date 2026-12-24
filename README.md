# QuimioCare — módulo móvil de quimioterapia

Aplicación Android de acompañamiento durante quimioterapia, organizada como monorepositorio pnpm. El entorno académico utiliza pacientes sintéticos y material educativo autorizado de CUIDAQUIMIO y puede demostrarse sin depender del módulo clínico/web externo.

## Estado de esta entrega

La app conserva registros, borradores, historial y archivos clínicos cifrados y separados por cuenta y entorno. Utiliza el SDK PowerSync como único emisor clínico, sesiones renovables, aceptación de términos por edición y un gateway propio. Los flujos incluyen signos vitales, seguimiento ePRO global, perfil con protocolo formal mFOLFOX6 (cáncer de colon eviQ 637) y fármacos activos, vinculación inmediata con refresco reactivo de formularios e infografías, registro automático de notificaciones push de dispositivo (UUIDv4 estable), rediseño visual de selección de días en recordatorios y agenda compartida, y biblioteca multimedia de imágenes y videos de YouTube.

Además:

- **Orientación de síntomas** basada en la UKONS Triage Tool v3 (2024), adaptada al paciente con las decisiones D1 a D6 aprobadas por el enfermero guía. Es un prototipo académico: no se validó con pacientes reales y no avisa a ningún profesional.
- **Privacidad y mis datos:** el paciente puede revocar su consentimiento (los envíos se detienen y la app avisa al servidor) y ve cómo acceder, corregir o eliminar sus datos (Ley 21.719).
- **Recordatorios a la hora exacta:** un módulo nativo propio en Kotlin (`apps/mobile/modules/exact-alarm`) pide el permiso «Alarmas y recordatorios» (`SCHEDULE_EXACT_ALARM`) y, al concederlo, reprograma todos los avisos.

El flujo de bienvenida guía automáticamente al usuario nuevo al inicio tras aceptar los consentimientos, y la pantalla de inicio permite habilitar avisos pendientes en tiempo real y avisa cuando la sesión o el consentimiento necesitan una acción. En el simulador, la interfaz Swagger (/quimiocare/docs/preparacion/) se encuentra organizada en categorías temáticas para facilitar la inspección formal. La app entra solo con Google; las cuentas sintéticas no admiten datos de pacientes reales.

El detalle de cada funcionalidad, la arquitectura y las pruebas de la app está en [apps/mobile/README.md](apps/mobile/README.md).

## Estructura

| Ruta                  | Responsabilidad                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| `apps/mobile/`        | Expo, React Native y TypeScript; rutas finas y funcionalidades separadas                               |
| `apps/simulator/`     | 18 operaciones clínicas, una IA determinista y seis helpers demo, con PostgreSQL                       |
| `packages/contracts/` | OpenAPI originales preservados, tipos, validación de fronteras y ediciones propias identificadas       |
| `infra/demo/`         | Contenedores, origen y almacenamiento persistente, migraciones/semillas y configuración privada local  |
| `infra/powersync/`    | Servicio fijado y reglas de réplica autorizada                                                         |
| `infra/universidad/`  | Despliegue en el servidor de la universidad: contenedores Quadlet (Podman), proxy, PowerSync y scripts |
| `apps/gateway/`       | Gateway operativo: autenticación, dispositivos, agenda compartida y asistente                          |
| `vendor/`             | Dependencias incluidas en el repositorio (SheetJS `xlsx`); ver `vendor/README.md`                      |

La biblioteca permite descargar imágenes PNG/JPEG con verificación de integridad y consultar videos de YouTube solo online. No ofrece PDF educativos. Los reportes PDF/XLSX son una función diferente y se conservan. El catálogo CUIDAQUIMIO corresponde a las 42 infografías publicadas en el servidor el 02-11-2026 (mismo contenido del sitio revisado el 28-10-2026, exportado de nuevo en PNG) y sus 44 videos, con sus fuentes y textos accesibles. La sección Podcast enlaza los cuatro audios originales de Google Drive, solo online y en orden pedagógico; no descarga ni almacena audio.

## Requisitos

- Node 22.23.4 recomendado en `.nvmrc`; también se admite Node 24 según package.json.
- pnpm 11.19.0 fijado por el repositorio.
- Android físico con compilación propia para módulos nativos.
- Podman con proveedor Compose para el entorno previsto; Docker Compose es una alternativa de comprobación local. La universidad requiere su aceptación operativa propia.

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test:local
pnpm test:ui
pnpm test:contracts
pnpm test:simulator
pnpm build:services
```

Las pruebas HTTP requieren `TEST_DATABASE_URL` con credenciales privadas y una base sintética separada cuyo nombre termine en `_test`:

```bash
pnpm test:integration
```

No ejecutar esta suite sobre la base que usa el teléfono: reinicia datos de prueba. El runner no sustituye PostgreSQL por memoria ni omite la suite cuando falta configuración.

## Ejecutar la aplicación

```bash
pnpm --filter @modulo-movil-oncologia/mobile start
pnpm --filter @modulo-movil-oncologia/mobile run android
```

Antes hay que definir `EXPO_PUBLIC_APP_ENV=universidad-demo` y las direcciones `EXPO_PUBLIC_*` (ver `apps/mobile/README.md`); sin ellas la app queda «sin configurar».

## Compilar el APK

El APK de entrega lo compila GitHub Actions con `.github/workflows/build-apk.yml` en cada push a `main`, o a mano sobre cualquier rama:

```bash
gh workflow run build-apk.yml --ref <rama> -f android_abi=arm64-v8a
```

Para compilarlo en un equipo Windows, el repositorio debe estar en una **ruta corta y sin tildes** (por ejemplo, `C:\qc`). Con una tilde, Gradle no resuelve la ruta, y con una ruta larga los módulos C++ (op-sqlite, worklets) superan el largo máximo de ruta de Windows. Los pasos son los mismos del flujo, con `ANDROID_HOME` apuntando al Android SDK:

```bash
pnpm install --frozen-lockfile
pnpm --filter @modulo-movil-oncologia/mobile exec expo prebuild --platform android --no-install
cd apps/mobile/android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a -x lint -x lintVitalAnalyzeRelease -x test
```

El APK de entrega se firma con una clave propia. En GitHub se usan los secretos `QC_SIGNING_KEYSTORE_BASE64` y `QC_SIGNING_PASSWORD`; en un equipo local, `QC_SIGNING_PROPERTIES` con la ruta de un archivo privado de Gradle (`storeFile`, `storePassword`, `keyAlias` y `keyPassword`). Sin la clave, la compilación de entrega se detiene. La clave nunca va en el repositorio.

## Limitaciones y trabajo futuro

Es un prototipo académico con pacientes sintéticos. Las limitaciones están detalladas en [apps/mobile/README.md](apps/mobile/README.md#limitaciones-conocidas); las principales son:

- La orientación UKONS no se validó con pacientes y no consta una licencia escrita de UKONS.
- Las reglas de PowerSync apuntan a la tabla de pacientes del simulador; antes de un uso real hay que reescribirlas contra el módulo clínico.
- La app avisa la revocación del consentimiento al servidor con una operación propia (C-18), que el contrato clínico original no tiene. El paciente igual debe avisar a su centro de salud.
- Solo funciona en Android y usa siempre la hora de Chile continental.
- Desde la 1.0.0 el APK usa una firma propia: quien tenga la 0.1.0 debe desinstalarla y pierde los registros que no se hayan enviado.
- `pnpm audit --prod` informaba el 23-12-2026 cuatro avisos moderados, de `glob` y `minimatch`. Llegan a través de Jest, la herramienta de pruebas, y quedan como riesgo aceptado. Los avisos de `semver` y `plist` se corrigen con `overrides` en `pnpm-workspace.yaml`; `plist` 5 también es solo ESM, pero únicamente lo usan las herramientas de compilación de iOS (`xcode`), que lo cargan con `require()` en Node 22.12 o superior.

Trabajo futuro: enviar los episodios ámbar y rojo de la orientación al equipo tratante.
