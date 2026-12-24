import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const projectRoot = resolve(__dirname, '../..');
const require = createRequire(resolve(projectRoot, 'package.json'));
const expoConfig = require(
  require.resolve('@expo/config', { paths: [require.resolve('expo/package.json')] }),
) as typeof import('@expo/config');
const { applySecureNetwork } = require('./plugins/withSecureNetwork.js') as {
  applySecureNetwork: (manifest: {
    manifest: { application?: { $: Record<string, string> }[] };
  }) => void;
};

const { applyOkHttpKeepalive, PING_SECONDS } = require('./plugins/withOkHttpKeepalive.js') as {
  applyOkHttpKeepalive: (contents: string) => string;
  PING_SECONDS: number;
};

type GradleProperty = { type: string; key?: string; value: string };
const { applyReproducibleGradle, enableR8, applyKeepRules } =
  require('./plugins/withReproducibleGradle.js') as {
    applyReproducibleGradle: (contents: string) => string;
    enableR8: (properties: GradleProperty[]) => GradleProperty[];
    applyKeepRules: (contents: string) => string;
  };

const { applyReleaseSigning } = require('./plugins/withReleaseSigning.js') as {
  applyReleaseSigning: (contents: string) => string;
};
/** Parte de app/build.gradle que genera Expo SDK 58: la entrega usa la clave de depuración. */
const APP_GRADLE = [
  'android {',
  '    signingConfigs {',
  '        debug {',
  "            storeFile file('debug.keystore')",
  '        }',
  '    }',
  '    buildTypes {',
  '        debug {',
  '            signingConfig signingConfigs.debug',
  '        }',
  '        release {',
  '            // Caution! In production, you need to generate your own keystore file.',
  '            signingConfig signingConfigs.debug',
  '            minifyEnabled false',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** Versión resumida del MainApplication.kt que genera Expo SDK 58 (React Native 0.88). */
const MAIN_APPLICATION = [
  'package cl.ubiobio.quimiocare',
  '',
  'import android.app.Application',
  'import android.content.res.Configuration',
  '',
  'class MainApplication : Application(), ReactApplication {',
  '  override fun onCreate() {',
  '    super.onCreate()',
  '    loadReactNative(this)',
  '    ApplicationLifecycleDispatcher.onApplicationCreate(this)',
  '  }',
  '}',
  '',
].join('\n');

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

function plugins() {
  const { exp } = expoConfig.getConfig(projectRoot, { skipSDKVersionRequirement: true });
  return (exp.plugins ?? []).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
}

describe('configuración Expo del APK universitario', () => {
  it('no incluye el cliente de desarrollo ni paquetes sin uso', () => {
    const { dependencies } = require('./package.json') as { dependencies: Record<string, string> };
    for (const name of ['expo-dev-client', 'expo-screen-orientation', 'expo-sqlite']) {
      expect(plugins()).not.toContain(name);
      expect(dependencies).not.toHaveProperty([name]);
    }
  });
  it('usa una sola configuración dinámica: app.config.ts', () => {
    expect(existsSync(resolve(projectRoot, 'app.config.js'))).toBe(false);
    expect(expoConfig.getConfigFilePaths(projectRoot).dynamicConfigPath).toBe(
      resolve(projectRoot, 'app.config.ts'),
    );
  });

  it('no incluye plugins de diagnóstico, aunque se pidan por variables de entorno', () => {
    process.env.EXPO_PUBLIC_P01_PROBE_ENABLED = 'true';
    process.env.EXPO_PUBLIC_P04_PROBE_ENABLED = 'true';
    process.env.EXPO_PUBLIC_DEMO_MODE = 'true';
    const names = plugins();
    expect(names).toContain('./plugins/withSecureNetwork.js');
    expect(names.some((name) => /withP0\dDiagnostics/.test(String(name)))).toBe(false);
    for (const file of ['withP01Diagnostics.js', 'withP04Diagnostics.js'])
      expect(existsSync(resolve(projectRoot, 'plugins', file))).toBe(false);
  });

  it('el manifiesto prohíbe el tráfico sin cifrar en cualquier compilación', () => {
    process.env.EXPO_PUBLIC_P01_PROBE_ENABLED = 'true';
    process.env.EXPO_PUBLIC_DEMO_MODE = 'true';
    const manifest = {
      manifest: { application: [{ $: { 'android:usesCleartextTraffic': 'true' } }] },
    };
    applySecureNetwork(manifest);
    expect(manifest.manifest.application[0]!.$['android:usesCleartextTraffic']).toBe('false');
  });

  it('bloquea los permisos que la app no usa, sin quitar los necesarios', () => {
    const { exp } = expoConfig.getConfig(projectRoot, { skipSDKVersionRequirement: true });
    expect([...(exp.android?.blockedPermissions ?? [])].sort()).toEqual([
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ]);
    expect(exp.android?.permissions).toContain('android.permission.SCHEDULE_EXACT_ALARM');
  });

  it('falla de forma explícita si el manifiesto no tiene application', () => {
    expect(() => applySecureNetwork({ manifest: {} })).toThrow(/application/);
  });

  it('registra el plugin que agrega el ping HTTP/2 al cliente de red', () => {
    expect(plugins()).toContain('./plugins/withOkHttpKeepalive.js');
  });

  it('instala la fábrica con ping antes de cargar React Native, una sola vez', () => {
    const once = applyOkHttpKeepalive(MAIN_APPLICATION);
    expect(once).toContain('import com.facebook.react.modules.network.OkHttpClientProvider');
    expect(once).toContain('import java.util.concurrent.TimeUnit');
    expect(once).toContain(`.pingInterval(${PING_SECONDS}, TimeUnit.SECONDS)`);
    expect(once).toContain('OkHttpClientProvider.createClientBuilder(applicationContext)');
    // La fábrica de conexiones debe existir antes de que React Native o Expo creen su cliente HTTP.
    expect(once.indexOf('setOkHttpClientFactory')).toBeGreaterThan(
      once.indexOf('super.onCreate()'),
    );
    expect(once.indexOf('setOkHttpClientFactory')).toBeLessThan(once.indexOf('loadReactNative'));
    expect(applyOkHttpKeepalive(once)).toBe(once);
    expect(PING_SECONDS).toBeGreaterThan(0);
    expect(PING_SECONDS).toBeLessThan(60);
  });

  it('falla de forma explícita si MainApplication no tiene el formato esperado', () => {
    expect(() => applyOkHttpKeepalive('class Otra {}')).toThrow(/formato inesperado/);
    expect(() =>
      applyOkHttpKeepalive('package cl.x\n\nclass MainApplication : Application() {}\n'),
    ).toThrow(/super.onCreate/);
  });

  it('declara como entradas de Gradle la configuración pública, sin variables de laboratorio', () => {
    const gradle = applyReproducibleGradle('android {}\n');
    for (const key of ['APP_ENV', 'CLINICAL_URL', 'GATEWAY_URL', 'POWERSYNC_URL', 'AUTH_URL'])
      expect(gradle).toContain(`"EXPO_PUBLIC_${key}"`);
    expect(gradle).toContain('--reset-cache');
    expect(gradle).not.toMatch(/EXPO_PUBLIC_P0[14]_|EXPO_PUBLIC_P07_HTTP_PROBE_URL/);
    expect(applyReproducibleGradle(gradle)).toBe(gradle);
  });

  it('activa R8 aunque la plantilla de Expo lo desactive', () => {
    const key = 'android.enableMinifyInReleaseBuilds';
    const other = { type: 'property', key: 'hermesEnabled', value: 'true' };
    const on = { type: 'property', key, value: 'true' };
    expect(enableR8([{ type: 'property', key, value: 'false' }, other])).toEqual([other, on]);
    expect(enableR8([other])).toEqual([other, on]);
  });

  it('R8 conserva completas la base cifrada y PowerSync, que se usan desde código nativo', () => {
    const rules = applyKeepRules('# reglas de la plantilla\n');
    expect(rules).toContain('# reglas de la plantilla');
    for (const name of ['com.op.sqlite', 'com.powersync'])
      expect(rules).toContain(`-keep class ${name}.** { *; }`);
    expect(applyKeepRules(rules)).toBe(rules);
  });

  it('firma la entrega con la clave propia y deja la de depuración solo para desarrollar', () => {
    const gradle = applyReleaseSigning(APP_GRADLE);
    const types = gradle.slice(gradle.indexOf('buildTypes'));
    const release = types.slice(types.indexOf('release {'), types.indexOf('minifyEnabled'));
    expect(release).toContain('signingConfig signingConfigs.release');
    expect(release).not.toContain('signingConfigs.debug');
    expect(types.slice(0, types.indexOf('release {'))).toContain('signingConfigs.debug');
    // Sin la clave la compilación se detiene, en vez de entregar un APK sin firma o con otra.
    expect(gradle).toContain('QC_SIGNING_PROPERTIES');
    expect(gradle).toContain('throw new GradleException');
    expect(applyReleaseSigning(gradle)).toBe(gradle);
    expect(plugins()).toContain('./plugins/withReleaseSigning.js');
  });

  it('se detiene si la plantilla de firma cambió', () => {
    expect(() => applyReleaseSigning('android {}\n')).toThrow(/firma/);
  });

  it('es la versión 1.0.0', () => {
    const { exp } = expoConfig.getConfig(projectRoot, { skipSDKVersionRequirement: true });
    expect([exp.version, exp.android?.versionCode]).toEqual(['1.0.0', 2]);
  });

  it('actualiza la lista de entradas de un proyecto Android ya generado', () => {
    const current = applyReproducibleGradle('android {}\n');
    const old = current.replace(
      '"EXPO_PUBLIC_APP_ENV", ',
      '"EXPO_PUBLIC_APP_ENV", "EXPO_PUBLIC_P04_LAB_ONLY", ',
    );
    expect(old).not.toBe(current);
    expect(applyReproducibleGradle(old)).toBe(current);
  });

  it('falla de forma explícita si no reconoce el bloque Gradle ya generado', () => {
    const broken = applyReproducibleGradle('android {}\n').replace('"EXPO_PUBLIC_APP_ENV", ', '');
    expect(() => applyReproducibleGradle(broken)).toThrow(/bloque Gradle/);
  });
});
