import { Directory, Paths } from 'expo-file-system';
import type { SqlConnection } from '../local/core/sql';

export const protectedDirectory = () => new Directory(Paths.document, 'qc_secure');
export const privateSyncLogger = { log: () => undefined };

export async function assertEncryptedDatabase(connection: SqlConnection) {
  const version = await connection.first<{ cipher_version: string }>('PRAGMA cipher_version');
  if (!version?.cipher_version) throw new Error('El almacenamiento nativo no acredita SQLCipher.');
  const integrity = await connection.first<{ integrity_check: string }>('PRAGMA integrity_check');
  if (integrity?.integrity_check !== 'ok')
    throw new Error('La base cifrada requiere recuperación.');
}
