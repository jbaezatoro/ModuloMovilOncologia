/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads CommonJS configuration. */
const { getDefaultConfig } = require('expo/metro-config');
const { createHash } = require('node:crypto');

const config = getDefaultConfig(__dirname);
// En el CI Expo no permite --reset-cache. Por eso cada entorno guarda su propia caché de Metro,
// para que un paquete de demo o de laboratorio guardado no se cuele en otra variante de la app.
const publicEnvironment = Object.entries(process.env)
  .filter(([key]) => key.startsWith('EXPO_PUBLIC_'))
  .sort(([left], [right]) => left.localeCompare(right));
config.cacheVersion =
  'quimiocare-public-env-' +
  createHash('sha256').update(JSON.stringify(publicEnvironment)).digest('hex');

module.exports = config;
