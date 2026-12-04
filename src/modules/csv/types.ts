// csv module - types.

import type { LeadInput } from "@/modules/pipeline/types";

export type LeadImportField =
  "company" | "contactName" | "email" | "phone" | "sector" | "source" | "status" | "notes";

/** One row of an import file after validation. */
export type LeadImportRow = {
  /** The line in the file (the header is line 1). */
  line: number;
  values: Partial<Record<LeadImportField, string>>;
  errors: string[];
  /** The lead to create; null when the row has errors. Custom field values per E18-03. */
  data:
    | (Omit<LeadInput, "ownerId" | "customFields"> & {
        customFields?: Record<string, string | number | boolean>;
      })
    | null;
};

export type LeadImportValidation = { rows: LeadImportRow[]; error?: string };

/** What the preview shows: the rows without the parsed data. */
export type LeadImportPreview = {
  /** `duplicateOf`: an existing lead the row looks like (E18-04); it is still imported. */
  rows: (Omit<LeadImportRow, "data"> & { duplicateOf?: string })[];
  /** Valid rows that look like an existing lead. */
  duplicates?: number;
  valid: number;
  invalid: number;
};

export type LeadImportResult = { imported: number; skipped: { line: number; errors: string[] }[] };

export const EXPORT_ENTITIES = ["leads", "accounts", "opportunities"] as const;
export type ExportEntity = (typeof EXPORT_ENTITIES)[number];
