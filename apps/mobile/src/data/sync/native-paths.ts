/** expo-sqlite entrega una ruta de Android y Expo File necesita una URI: aquí se convierte. */
export function sqliteDirectoryUri(path: string): string {
  if (path.startsWith('file://')) return path;
  if (!path.startsWith('/')) throw new Error('El directorio SQLite no es absoluto.');
  return 'file://' + path;
}
