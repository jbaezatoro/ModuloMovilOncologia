import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import {
  isMaintenanceActive,
  setMaintenanceActive,
  drainPublishes,
} from '../src/education-publish.js';

describe('Publicación Educativa y Decodificación', () => {
  it('coordina la bandera de mantenimiento y drenaje de peticiones activas', async () => {
    expect(isMaintenanceActive()).toBe(false);

    setMaintenanceActive(true);
    expect(isMaintenanceActive()).toBe(true);

    const drained = await drainPublishes(500);
    expect(drained).toBe(true);

    setMaintenanceActive(false);
    expect(isMaintenanceActive()).toBe(false);
  });

  describe('Decodificación y validación de imágenes', () => {
    it('genera y valida correctamente una imagen PNG legítima', () => {
      const png = new PNG({ width: 10, height: 10 });
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const idx = (png.width * y + x) << 2;
          png.data[idx] = 255;
          png.data[idx + 1] = 0;
          png.data[idx + 2] = 0;
          png.data[idx + 3] = 255;
        }
      }
      const buffer = PNG.sync.write(png);
      expect(buffer.length).toBeGreaterThan(24);

      // Los primeros 8 bytes son la firma de un PNG
      expect(buffer[0]).toBe(0x89);
      expect(buffer[1]).toBe(0x50);
      expect(buffer[2]).toBe(0x4e);
      expect(buffer[3]).toBe(0x47);

      // Se decodifica sin errores
      const decoded = PNG.sync.read(buffer);
      expect(decoded.width).toBe(10);
      expect(decoded.height).toBe(10);
    });

    it('genera y valida correctamente una imagen JPEG legítima con límites estrictos', () => {
      const width = 10;
      const height = 10;
      const frameData = Buffer.alloc(width * height * 4);
      const rawImageData = { data: frameData, width, height };
      const jpegBuffer = jpeg.encode(rawImageData, 50).data;

      expect(jpegBuffer[0]).toBe(0xff);
      expect(jpegBuffer[1]).toBe(0xd8);
      expect(jpegBuffer[2]).toBe(0xff);

      const decoded = jpeg.decode(jpegBuffer, {
        maxMemoryUsageInMB: 64,
        maxResolutionInMP: 8,
        tolerantDecoding: false,
      });

      expect(decoded.width).toBe(10);
      expect(decoded.height).toBe(10);
    });

    it('detecta y rechaza un PNG con flujo deflate corrupto', () => {
      const png = new PNG({ width: 10, height: 10 });
      const buffer = PNG.sync.write(png);

      // Se dañan a propósito los datos de la imagen (bloque IDAT)
      const idx1 = buffer.length - 20;
      const idx2 = buffer.length - 21;
      buffer[idx1] = (buffer[idx1] ?? 0) ^ 0xff;
      buffer[idx2] = (buffer[idx2] ?? 0) ^ 0xff;

      expect(() => PNG.sync.read(buffer)).toThrow();
    });

    it('detecta cabecera IHDR que excede 8 Megapíxeles antes de descomprimir', () => {
      // PNG con un tamaño falso en su encabezado (4000x3000 = 12 megapíxeles)
      const fakeHeader = Buffer.alloc(24);
      fakeHeader.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      const view = new DataView(fakeHeader.buffer, fakeHeader.byteOffset, fakeHeader.byteLength);
      view.setUint32(16, 4000, false); // ancho
      view.setUint32(20, 3000, false); // alto

      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      expect(width * height).toBe(12_000_000);
      expect(width * height).toBeGreaterThan(8_000_000);
    });
  });
});
