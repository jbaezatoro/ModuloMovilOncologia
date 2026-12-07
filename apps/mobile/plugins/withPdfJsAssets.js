// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withDangerousMod, withAppBuildGradle } = require('expo/config-plugins');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');

/**
 * Plugin de Expo que copia los archivos de Mozilla PDF.js al proyecto Android, en dos momentos:
 * 1. Al correr 'expo prebuild', directo a la carpeta de assets nativa.
 * 2. Al compilar con Gradle, con la tarea 'copyPdfJsAssets' que corre antes de preBuild.
 * Así los archivos siempre están, aunque se compile sin pasar por prebuild.
 */
function withPdfJsAssets(config) {
  // 1. En 'expo prebuild', copia assets/pdfjs a android/app/src/main/assets/pdfjs
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const srcDir = path.resolve(projectRoot, 'assets/pdfjs');
      const destDir = path.resolve(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/assets/pdfjs',
      );
      if (fs.existsSync(srcDir)) {
        fs.mkdirSync(destDir, { recursive: true });
        for (const file of fs.readdirSync(srcDir)) {
          fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
        }
      }
      return modConfig;
    },
  ]);

  // 2. En 'app/build.gradle', tarea que hace la misma copia al compilar solo con Gradle o en un CI limpio
  config = withAppBuildGradle(config, (modConfig) => {
    let buildGradle = modConfig.modResults.contents;
    const marker = '// QuimioCare: Copy PDF.js assets into Android assets';
    if (!buildGradle.includes(marker)) {
      buildGradle += `
${marker}
tasks.register("copyPdfJsAssets", Copy) {
    from(file("\${projectDir}/../../assets/pdfjs"))
    into(file("\${projectDir}/src/main/assets/pdfjs"))
}
preBuild.dependsOn(copyPdfJsAssets)
`;
      modConfig.modResults.contents = buildGradle;
    }
    return modConfig;
  });

  return config;
}

module.exports = withPdfJsAssets;
