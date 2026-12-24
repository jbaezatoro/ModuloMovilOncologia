import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Directory, File, Paths } from 'expo-file-system';
import { shareReportFile } from '../local/files/report-storage';
import type { SqlConnection } from '../local/core/sql';
import { activateFileCipher, type FileCipher } from './file-protection';
import { migrateClinicalFiles } from './native-files';

const { shareAsync } = vi.hoisted(() => ({ shareAsync: vi.fn() }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync }));
vi.mock('./native-cipher', () => ({
  encryptedFile: (bytes: Uint8Array) => bytes[0] === 0xff,
}));

const patient = '11111111-1111-4111-8111-111111111111';
const content = new Uint8Array([1, 2, 3, 4, 5, 6]);
// Como en la app, la carpeta vigente incluye el entorno y es distinta de la antigua.
const reports = () => new Directory(Paths.document, 'reportes_locales', 'entorno', patient);
/** Cifrado de prueba: agrega una marca al comienzo para distinguir el archivo protegido. */
const cipher: FileCipher = {
  protect: async (_path, bytes) => new Uint8Array([0xff, ...bytes]),
  unprotect: async (_path, bytes) => bytes.slice(1),
  owns: () => true,
  directory: (root, id) => new Directory(Paths.document, root, 'entorno', id).uri,
};

// Desde Expo SDK 58, File.write() es asíncrono: el archivo no está completo hasta que termina.
describe('cada archivo se termina de escribir antes de usarlo', () => {
  let release: () => void;
  beforeEach(() => {
    const write = File.prototype.write;
    vi.spyOn(File.prototype, 'write').mockImplementation(async function (
      this: File,
      ...args: Parameters<File['write']>
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await write.apply(this, args);
    });
    // El sistema de archivos simulado no trae estas dos partes de la API de Expo.
    Object.defineProperties(File.prototype, {
      create: {
        configurable: true,
        value(this: File) {
          reports().create({ intermediates: true, idempotent: true });
          void Reflect.apply(write, this, ['']);
        },
      },
      parentDirectory: {
        configurable: true,
        get(this: File) {
          return new Directory(this.uri, '..');
        },
      },
    });
    release = activateFileCipher(cipher);
  });
  afterEach(() => {
    release();
    vi.restoreAllMocks();
    Reflect.deleteProperty(File.prototype, 'create');
    Reflect.deleteProperty(File.prototype, 'parentDirectory');
  });

  it('comparte el reporte completo y no deja la copia temporal sin cifrar', async () => {
    const report = new File(reports(), 'reporte_30d_1791157123508.pdf');
    await report.write(await cipher.protect(report.uri, content));
    let shared: Uint8Array | null = null;
    shareAsync.mockImplementationOnce(async (uri: string) => {
      shared = await new File(uri).bytes();
    });
    expect(await shareReportFile(report.uri, 'pdf')).toBe('shared_sheet_opened');
    expect(shared).toEqual(content);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(new Directory(Paths.cache, 'qc_share').list()).toEqual([]);
    await report.delete();
  });

  it('verifica la copia cifrada completa antes de reemplazar el archivo original', async () => {
    const report = new File(reports(), 'reporte_7d_1791157123508.pdf');
    await report.write(content);
    const connection = { run: vi.fn(async () => undefined) } as unknown as SqlConnection;
    await migrateClinicalFiles(patient, cipher, connection, undefined, false);
    expect(await report.bytes()).toEqual(await cipher.protect(report.uri, content));
    expect(reports().list()).toHaveLength(1);
  });
});
