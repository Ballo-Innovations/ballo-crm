// files module - files on leads, deals and accounts (E15-06). Pure rules: which files are
// allowed and why one is refused, where a file is stored, and how its name is shown.

/** The one table of allowed file types: extension, the type it is served as, and its label. */
export const FILE_TYPES: readonly { ext: string; mime: string; label: string }[] = [
  { ext: "pdf", mime: "application/pdf", label: "PDF" },
  {
    ext: "docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    label: "Word",
  },
  {
    ext: "xlsx",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    label: "Excel",
  },
  {
    ext: "pptx",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    label: "PowerPoint",
  },
  { ext: "csv", mime: "text/csv", label: "CSV" },
  { ext: "txt", mime: "text/plain", label: "Text" },
  { ext: "png", mime: "image/png", label: "PNG image" },
  { ext: "jpg", mime: "image/jpeg", label: "JPEG image" },
  { ext: "jpeg", mime: "image/jpeg", label: "JPEG image" },
];

/** The largest file accepted: 10 MB. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Files on one record, at most. */
export const MAX_FILES_PER_RECORD = 50;

export const ALLOWED_LABEL = [...new Set(FILE_TYPES.map((t) => t.label))].join(", ");

/** The `accept` attribute for a file input. */
export const ACCEPT = FILE_TYPES.map((t) => `.${t.ext}`).join(",");

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export type FileCheck = { ok: true; mime: string; name: string } | { ok: false; reason: string };

/**
 * Whether a file may be stored, and if not, why, in words for the person uploading it. The type
 * comes from the extension; a browser's claimed type that disagrees is refused, so a file is
 * always served as what its name says it is.
 */
export function checkFile(file: { name: string; size: number; type?: string | null }): FileCheck {
  const name = cleanName(file.name);
  if (!name) return { ok: false, reason: "The file has no name." };
  if (file.size <= 0) return { ok: false, reason: `${name} is empty.` };
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      reason: `${name} is ${sizeLabel(file.size)}; files can be up to ${sizeLabel(MAX_FILE_BYTES)}.`,
    };
  }
  const type = FILE_TYPES.find((t) => t.ext === extensionOf(name));
  if (!type) {
    return { ok: false, reason: `${name} isn't a file type we keep. Use ${ALLOWED_LABEL}.` };
  }
  const claimed = (file.type ?? "").toLowerCase();
  const generic = !claimed || claimed === "application/octet-stream";
  if (!generic && claimed !== type.mime && !(type.ext === "csv" && claimed.includes("csv"))) {
    return { ok: false, reason: `${name} doesn't look like a ${type.label} file.` };
  }
  return { ok: true, mime: type.mime, name };
}

/** A file name safe to show and to send back: no path, no control characters, at most 120. */
export function cleanName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base
    .replace(/[\u0000-\u001f\u007f"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= 120) return clean;
  const ext = extensionOf(clean);
  return ext ? `${clean.slice(0, 119 - ext.length)}.${ext}` : clean.slice(0, 120);
}

/** Where a file lives in the store: always under its organisation's prefix. */
export function storageKey(organisationId: string, fileId: string): string {
  return `org/${organisationId}/files/${fileId}`;
}

/** "840 KB", "2.4 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Content-Disposition for a download, with the name readable in every browser. */
export function attachmentHeader(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export type FileTarget = { type: "lead" | "opportunity" | "account"; id: string };
