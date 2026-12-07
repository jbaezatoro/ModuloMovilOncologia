import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  if (!config.name || !config.slug) throw new Error('Faltan nombre y slug de Expo.');
  const android = { ...config.android };
  // La configuración de Firebase está solo en local o la entrega el CI. Si falta (repositorio
  // recién clonado), igual se debe poder compilar en local.
  if (android.googleServicesFile && !existsSync(resolve(__dirname, android.googleServicesFile)))
    delete android.googleServicesFile;
  return { ...config, name: config.name, slug: config.slug, android };
};
