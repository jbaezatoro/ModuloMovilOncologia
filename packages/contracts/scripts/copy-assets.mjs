import { cpSync, mkdirSync } from 'node:fs';

// tsc solo copia los JSON que se importan. Este script copia también los fixtures binarios
// y los archivos de procedencia, que deben ir junto al módulo compilado.
const root = new URL('../', import.meta.url);
mkdirSync(new URL('dist/', root), { recursive: true });
for (const dir of ['fixtures', 'specs', 'schemas']) {
  cpSync(new URL(`${dir}/`, root), new URL(`dist/${dir}/`, root), { recursive: true });
}
