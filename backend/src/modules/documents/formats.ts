import path from "node:path";

export type SignatureKind = "pdf" | "zip_office" | "rtf" | "text";

export interface FormatSpec {
  extension: string;
  mimeTypes: string[];
  signature: SignatureKind;
}

/**
 * 25 supported document & technical formats.
 */
export const SUPPORTED_FORMATS: Record<string, FormatSpec> = {
  ".pdf": { extension: ".pdf", mimeTypes: ["application/pdf"], signature: "pdf" },
  ".docx": {
    extension: ".docx",
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/octet-stream",
    ],
    signature: "zip_office",
  },
  ".odt": {
    extension: ".odt",
    mimeTypes: ["application/vnd.oasis.opendocument.text", "application/octet-stream"],
    signature: "zip_office",
  },
  ".rtf": {
    extension: ".rtf",
    mimeTypes: ["application/rtf", "text/rtf", "application/octet-stream"],
    signature: "rtf",
  },
  ".pptx": {
    extension: ".pptx",
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/octet-stream",
    ],
    signature: "zip_office",
  },
  ".xlsx": {
    extension: ".xlsx",
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/octet-stream",
    ],
    signature: "zip_office",
  },
  ".csv": { extension: ".csv", mimeTypes: ["text/csv", "application/csv", "text/plain"], signature: "text" },
  ".tsv": { extension: ".tsv", mimeTypes: ["text/tab-separated-values", "text/plain"], signature: "text" },
  ".txt": { extension: ".txt", mimeTypes: ["text/plain"], signature: "text" },
  ".md": { extension: ".md", mimeTypes: ["text/markdown", "text/plain", "application/octet-stream"], signature: "text" },
  ".mdx": { extension: ".mdx", mimeTypes: ["text/mdx", "text/markdown", "text/plain", "application/octet-stream"], signature: "text" },
  ".tex": { extension: ".tex", mimeTypes: ["application/x-tex", "text/x-tex", "text/plain", "application/octet-stream"], signature: "text" },
  ".bib": { extension: ".bib", mimeTypes: ["application/x-bibtex", "text/plain", "application/octet-stream"], signature: "text" },
  ".rst": { extension: ".rst", mimeTypes: ["text/x-rst", "text/plain", "application/octet-stream"], signature: "text" },
  ".adoc": { extension: ".adoc", mimeTypes: ["text/asciidoc", "text/plain", "application/octet-stream"], signature: "text" },
  ".html": { extension: ".html", mimeTypes: ["text/html"], signature: "text" },
  ".htm": { extension: ".htm", mimeTypes: ["text/html"], signature: "text" },
  ".xml": { extension: ".xml", mimeTypes: ["application/xml", "text/xml"], signature: "text" },
  ".epub": { extension: ".epub", mimeTypes: ["application/epub+zip", "application/octet-stream"], signature: "zip_office" },
  ".json": { extension: ".json", mimeTypes: ["application/json", "text/json", "text/plain"], signature: "text" },
  ".jsonl": { extension: ".jsonl", mimeTypes: ["application/x-ndjson", "application/jsonl", "text/plain", "application/octet-stream"], signature: "text" },
  ".yaml": { extension: ".yaml", mimeTypes: ["application/x-yaml", "text/yaml", "text/plain", "application/octet-stream"], signature: "text" },
  ".yml": { extension: ".yml", mimeTypes: ["application/x-yaml", "text/yaml", "text/plain", "application/octet-stream"], signature: "text" },
  ".toml": { extension: ".toml", mimeTypes: ["application/toml", "text/toml", "text/plain", "application/octet-stream"], signature: "text" },
  ".log": { extension: ".log", mimeTypes: ["text/plain", "application/octet-stream"], signature: "text" },
};

export function getFormatSpec(filename: string): FormatSpec | null {
  const ext = path.extname(filename).toLowerCase();
  return SUPPORTED_FORMATS[ext] ?? null;
}

export function validateMagicBytes(header: Buffer, signature: SignatureKind): boolean {
  if (header.length === 0) return false;

  switch (signature) {
    case "pdf":
      return header.subarray(0, 5).toString("ascii") === "%PDF-";
    case "zip_office":
      return (
        header.length >= 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        (header[2] === 0x03 || header[2] === 0x05)
      );
    case "rtf":
      return header.subarray(0, 5).toString("ascii") === "{\\rtf";
    case "text":
      // Reject binary files containing NUL bytes
      return !header.includes(0x00);
  }
}
