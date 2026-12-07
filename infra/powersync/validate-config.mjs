import { readFileSync } from 'node:fs';
import { SqlSyncRules } from '/app/packages/sync-rules/dist/index.js';

// Valida las reglas de PowerSync. Se corre dentro de la imagen oficial fijada,
// sin credenciales y sin conectarse a la base de datos.
const rules = readFileSync('/config/sync-config.yaml', 'utf8');
const errors = SqlSyncRules.validate(rules, { defaultSchema: 'public' });
if (errors.length) {
  for (const error of errors) process.stderr.write(String(error) + '\n');
  process.exitCode = 1;
} else {
  process.stdout.write('Configuración válida con el compilador PowerSync fijado.\n');
}
