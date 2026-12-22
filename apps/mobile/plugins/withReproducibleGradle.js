// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

/**
 * Plugin de Expo para que la compilación Android dé siempre el mismo resultado. Agrega:
 * 1. Las variables EXPO_PUBLIC_* como entradas de la tarea que arma el paquete de Metro, para
 *    que Gradle lo rehaga cuando cambian.
 * 2. `--reset-cache` en `extraPackagerArgs`, para que al cambiar de variante el paquete se arme
 *    de nuevo y no se reutilice una caché vieja.
 * 3. R8 desactivado: Expo SDK 58 lo activa por defecto y todavía no se ha probado con las
 *    librerías nativas de la app (base cifrada, PowerSync y notificaciones).
 */
const MARKER = '// QuimioCare: Reproducible Metro packager and demo mode settings';

const PUBLIC_INPUTS = [
  'EXPO_PUBLIC_APP_ENV',
  'EXPO_PUBLIC_CLINICAL_URL',
  'EXPO_PUBLIC_GATEWAY_URL',
  'EXPO_PUBLIC_AUTH_URL',
  'EXPO_PUBLIC_AUTH_ISSUER',
  'EXPO_PUBLIC_AUTH_AUDIENCE',
  'EXPO_PUBLIC_AUTH_PUBLIC_KEY',
  'EXPO_PUBLIC_AUTH_REDIRECT_URI',
  'EXPO_PUBLIC_EXPO_PROJECT_ID',
  'EXPO_PUBLIC_P07_SYNTHETIC_REVIEW',
  'EXPO_PUBLIC_POWERSYNC_URL',
];
const inputsList = '[' + PUBLIC_INPUTS.map((key) => `"${key}"`).join(', ') + ']';

function applyReproducibleGradle(contents) {
  if (contents.includes(MARKER)) {
    // Si prebuild reutiliza un proyecto Android ya generado, solo se pone al día la lista.
    const existing = /\["EXPO_PUBLIC_APP_ENV"[^\]]*\](?=\.each)/;
    if (!existing.test(contents))
      throw new Error(
        'No se reconoce el bloque Gradle reproducible; regenera el proyecto Android.',
      );
    return contents.replace(existing, inputsList);
  }
  return (
    contents +
    `
${MARKER}
afterEvaluate {
    tasks.matching { it.name.startsWith("createBundle") && it.name.endsWith("JsAndAssets") }.configureEach {
        def demoModeVal = findProperty("EXPO_PUBLIC_DEMO_MODE") ?: (System.getenv("EXPO_PUBLIC_DEMO_MODE") ?: "")
        inputs.property("EXPO_PUBLIC_DEMO_MODE", demoModeVal)
        ${inputsList}.each { key ->
            inputs.property(key, System.getenv(key) ?: "")
        }
        
        // Manejo compatible con ListProperty<String> o List estándar de Gradle
        try {
            if (extraPackagerArgs instanceof org.gradle.api.provider.ListProperty) {
                def currentArgs = extraPackagerArgs.getOrElse([])
                if (!currentArgs.contains("--reset-cache")) {
                    extraPackagerArgs.add("--reset-cache")
                }
            } else if (extraPackagerArgs instanceof List) {
                if (!extraPackagerArgs.contains("--reset-cache")) {
                    extraPackagerArgs.add("--reset-cache")
                }
            } else {
                extraPackagerArgs = ["--reset-cache"]
            }
        } catch (Exception ignored) {
            // Fallback para DSL de react { extraPackagerArgs }
        }
    }
}
`
  );
}

const R8_PROPERTY = 'android.enableMinifyInReleaseBuilds';

function disableR8(properties) {
  return [
    ...properties.filter((item) => item.type !== 'property' || item.key !== R8_PROPERTY),
    { type: 'property', key: R8_PROPERTY, value: 'false' },
  ];
}

module.exports = (config) =>
  withGradleProperties(
    withAppBuildGradle(config, (mod) => {
      mod.modResults.contents = applyReproducibleGradle(mod.modResults.contents);
      return mod;
    }),
    (mod) => {
      mod.modResults = disableR8(mod.modResults);
      return mod;
    },
  );
module.exports.applyReproducibleGradle = applyReproducibleGradle;
module.exports.disableR8 = disableR8;
