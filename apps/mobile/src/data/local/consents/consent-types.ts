export type TermDefinitionRecord = {
  termino_id: string;
  version: string;
  titulo: string;
  contenido_markdown: string;
  requerido: number;
  vigente_desde: string;
  vigente_hasta: string | null;
  huella_sha256: string;
  obtenido_en: string;
};

export type TermDefinitionBundle = {
  terminos: Array<{
    terminoId: string;
    version: string;
    titulo: string;
    contenidoMarkdown: string;
    requerido?: boolean | number;
    vigenteDesde: string;
    vigenteHasta?: string | null;
    obtenidoEn?: string;
  }>;
};
