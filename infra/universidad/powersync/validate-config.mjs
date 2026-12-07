import { readFileSync } from 'node:fs';
import { SqlSyncRules } from '/app/packages/sync-rules/dist/index.js';

// Valida las reglas de PowerSync. Se corre dentro de la imagen oficial fijada del servicio.
const rules = readFileSync('/config/sync-config.yaml', 'utf8');
const errors = SqlSyncRules.validate(rules, { defaultSchema: 'public' });
if (errors.length) {
  for (const error of errors) process.stderr.write(String(error) + '\n');
  process.exitCode = 1;
} else {
  process.stdout.write('Configuración PowerSync universitaria válida con el compilador fijado.\n');
}
