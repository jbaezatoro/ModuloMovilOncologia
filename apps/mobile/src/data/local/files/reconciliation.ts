export type ReconciliationResult = {
  markedUnavailable: number;
  cleanedOrphans: number;
  failedDeletions: number;
};

export type ReconciliationOps = {
  markDbUnavailable: (contenidoId: string) => Promise<void>;
  deleteDisk: (uri: string) => Promise<boolean>;
  checkDiskExists: (uri: string) => boolean | Promise<boolean>;
  isProtectedOrphan?: (uri: string) => boolean | Promise<boolean>;
};

/**
 * Pone de acuerdo las descargas registradas en la base con los archivos que hay en el disco:
 * 1) Si un archivo registrado ya no está en el disco, se marca como no disponible.
 * 2) Si hay un archivo en el disco sin registro, se borra, salvo que se esté escribiendo
 *    o que la revisión justo antes de borrar diga que hay que dejarlo.
 */
export async function reconcileCopiesCore(
  dbRecords: Array<{ contenido_id: string; ruta_local: string | null; estado?: string }>,
  diskFileUris: string[],
  ops: ReconciliationOps,
  activeWrites?: Set<string>,
): Promise<ReconciliationResult> {
  let markedUnavailable = 0;
  let cleanedOrphans = 0;
  let failedDeletions = 0;
  const validDbUris = new Set<string>();

  const norm = (p: string) => p.replace(/\\/g, '/');

  // 1. Archivos registrados que faltan en el disco
  for (const record of dbRecords) {
    if (!record.ruta_local) {
      if (record.estado !== 'error') {
        await ops.markDbUnavailable(record.contenido_id);
        markedUnavailable++;
      }
      continue;
    }
    let exists: boolean;
    try {
      exists = await ops.checkDiskExists(record.ruta_local);
    } catch {
      // Si no se pudo revisar el disco, no se marca como faltante: se deja como estaba
      validDbUris.add(norm(record.ruta_local));
      validDbUris.add(record.ruta_local);
      continue;
    }
    if (!exists) {
      if (record.estado !== 'error') {
        await ops.markDbUnavailable(record.contenido_id);
        markedUnavailable++;
      }
    } else {
      validDbUris.add(norm(record.ruta_local));
      validDbUris.add(record.ruta_local);
    }
  }

  // 2. Archivos en el disco que no tienen registro
  for (const uri of diskFileUris) {
    const normalizedUri = norm(uri);
    // Si se está escribiendo ahora, no se toca
    if (activeWrites) {
      if (activeWrites.has(uri) || activeWrites.has(normalizedUri)) {
        continue;
      }
    }
    if (!validDbUris.has(uri) && !validDbUris.has(normalizedUri)) {
      if (ops.isProtectedOrphan) {
        const isProtected = await ops.isProtectedOrphan(uri);
        if (isProtected) {
          continue;
        }
      }
      const deleted = await ops.deleteDisk(uri);
      if (deleted) {
        cleanedOrphans++;
      } else {
        failedDeletions++;
      }
    }
  }

  return { markedUnavailable, cleanedOrphans, failedDeletions };
}
