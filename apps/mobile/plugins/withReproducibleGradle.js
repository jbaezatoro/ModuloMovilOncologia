/* eslint-disable @typescript-eslint/no-require-imports */
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const {
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('expo/config-plugins');
/* eslint-enable @typescript-eslint/no-require-imports */

/**
 * Plugin de Expo para que la compilación Android dé siempre el mismo resultado. Agrega:
 * 1. Las variables EXPO_PUBLIC_* como entradas de la tarea que arma el paquete de Metro, para
 *    que Gradle lo rehaga cuando cambian.
 * 2. `--reset-cache` en `extraPackagerArgs`, para que al cambiar de variante el paquete se arme
 *    de nuevo y no se reutilice una caché vieja.
 * 3. R8 activado, sin depender del valor que traiga la plantilla, con reglas para conservar la
 *    base cifrada y PowerSync: sus librerías no traen reglas propias. Los errores de Java quedan
 *    ofuscados; para leerlos hay que guardar el mapping.txt de cada APK.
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

function enableR8(properties) {
  return [
    ...properties.filter((item) => item.type !== 'property' || item.key !== R8_PROPERTY),
    { type: 'property', key: R8_PROPERTY, value: 'true' },
  ];
}

const KEEP_MARKER = '# QuimioCare: librerías que se usan desde código nativo';
const KEEP_RULES = `
${KEEP_MARKER}
-keep class com.op.sqlite.** { *; }
-keep class com.powersync.** { *; }
`;

function applyKeepRules(contents) {
  return contents.includes(KEEP_MARKER) ? contents : contents + KEEP_RULES;
}

const withKeepRules = (config) =>
  withDangerousMod(config, [
    'android',
    (mod) => {
      const file = join(mod.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
      writeFileSync(file, applyKeepRules(readFileSync(file, 'utf8')));
      return mod;
    },
  ]);

module.exports = (config) =>
  withGradleProperties(
    withAppBuildGradle(withKeepRules(config), (mod) => {
      mod.modResults.contents = applyReproducibleGradle(mod.modResults.contents);
      return mod;
    }),
    (mod) => {
      mod.modResults = enableR8(mod.modResults);
      return mod;
    },
  );
module.exports.applyReproducibleGradle = applyReproducibleGradle;
module.exports.enableR8 = enableR8;
module.exports.applyKeepRules = applyKeepRules;
