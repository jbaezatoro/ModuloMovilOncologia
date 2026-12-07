/** Guarda credenciales. Toda versión que use la app debe cifrarlas con el almacén seguro del teléfono. */
export interface CredentialVault {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
