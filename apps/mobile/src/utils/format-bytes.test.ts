import { expect, it } from 'vitest';
import { formatBytes } from './format-bytes';

it('muestra el tamaño con coma decimal, como se escribe en Chile', () => {
  expect(formatBytes(0)).toBe('0 B');
  expect(formatBytes(1536)).toBe('1,5 KB');
  expect(formatBytes(76.6 * 1024 * 1024)).toBe('76,6 MB');
});
