// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Firma el APK de entrega con la clave propia de QuimioCare. La plantilla de Expo lo firma con una
 * clave de depuración pública: cualquiera podría crear una actualización que Android aceptaría.
 *
 * La clave nunca está en el repositorio. QC_SIGNING_PROPERTIES indica un archivo privado con
 * storeFile, storePassword, keyAlias y keyPassword. Si falta, la entrega no se compila; la versión
 * de depuración (`expo run:android`) no la necesita.
 */
const MARKER = '// QuimioCare: firma propia de la entrega';

const RELEASE_CONFIG = `        ${MARKER}
        release {
            def signingPath = System.getenv('QC_SIGNING_PROPERTIES')
            if (signingPath) {
                def signing = new Properties()
                file(signingPath).withReader('UTF-8') { signing.load(it) }
                storeFile file(signing.getProperty('storeFile'))
                storePassword signing.getProperty('storePassword')
                keyAlias signing.getProperty('keyAlias')
                keyPassword signing.getProperty('keyPassword')
            }
        }
`;

const RELEASE_GUARD = `
gradle.taskGraph.whenReady { graph ->
    def delivers = graph.allTasks.any { it.project == project && it.name ==~ /(package|bundle|assemble|install|validateSigning)Release/ }
    if (delivers && !System.getenv('QC_SIGNING_PROPERTIES')) {
        throw new GradleException('Falta la clave de firma de QuimioCare: define QC_SIGNING_PROPERTIES.')
    }
}
`;

function replaceOnce(contents, pattern, replacement) {
  const next = contents.replace(pattern, replacement);
  if (next === contents)
    throw new Error('No se reconoce la firma de la plantilla Android; revisa withReleaseSigning.');
  return next;
}

function applyReleaseSigning(contents) {
  if (contents.includes(MARKER)) return contents;
  const configured = replaceOnce(
    contents,
    /( {4}signingConfigs \{\r?\n)/,
    (match) => match + RELEASE_CONFIG,
  );
  return (
    replaceOnce(
      configured,
      /(buildTypes \{[\s\S]*?\n {8}release \{(?:(?!\n {8}\})[\s\S])*?)signingConfigs\.debug/,
      '$1signingConfigs.release',
    ) + RELEASE_GUARD
  );
}

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
    return mod;
  });
module.exports.applyReleaseSigning = applyReleaseSigning;
