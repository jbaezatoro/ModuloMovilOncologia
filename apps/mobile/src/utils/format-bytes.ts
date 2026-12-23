/** Escribe un tamaño de archivo con coma decimal, como se usa en Chile. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kilobytes = bytes / 1024;
  const [value, unit] = kilobytes < 1024 ? [kilobytes, 'KB'] : [kilobytes / 1024, 'MB'];
  return `${value.toFixed(1).replace('.', ',')} ${unit}`;
}
