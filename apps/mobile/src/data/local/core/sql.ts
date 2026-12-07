export type SqlValue = string | number | null;

export interface SqlConnection {
  /** Después de cambiar el esquema, refresca todas las conexiones de lectura (si el adaptador lo necesita). */
  refreshSchema?(): Promise<void>;
  exec(sql: string): Promise<void>;
  run(sql: string, values?: SqlValue[]): Promise<void>;
  first<T>(sql: string, values?: SqlValue[]): Promise<T | null>;
  all<T>(sql: string, values?: SqlValue[]): Promise<T[]>;
  transaction(work: (transaction: SqlConnection) => Promise<void>): Promise<void>;
}
