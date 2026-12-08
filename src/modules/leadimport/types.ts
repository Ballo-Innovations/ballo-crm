// leadimport module - types. A file dropped on Lead capture, Imports: who was read from it, how
// each person matches what the CRM already holds, and what happened when they were sent on.

import { z } from "zod";

export const IMPORT_KINDS = ["CSV", "PDF", "IMAGE"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/** One person read from a file. `key` is stable within the import, so a pick can name it. */
export type ReadPerson = {
  key: string;
  name: string | null;
  role: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
};

/**
 * How a person matches the CRM: a contact or company already on an account, an open lead with
 * the same email, phone or company, someone new, or too little to tell (no email and no phone,
 * or neither a name nor a company).
 */
export const PERSON_MATCHES = ["EXISTING_ACCOUNT", "EXISTING_LEAD", "NEW", "UNCLEAR"] as const;
export type PersonMatch = (typeof PERSON_MATCHES)[number];

export type ImportPerson = ReadPerson & { match: PersonMatch; accountName?: string };

export type ImportRead = {
  importId: string;
  fileName: string;
  kind: ImportKind;
  people: ImportPerson[];
};

export type ImportSent = { sent: number; skipped: number };

export type RecentImport = {
  id: string;
  fileName: string;
  kind: ImportKind;
  when: Date;
  /** "3 sent to Suggested", "Read, 4 people found, not sent yet". */
  summary: string;
  /** Still waiting for the person to pick who to send. */
  pending: boolean;
};

export const sendImportSchema = z.object({
  importId: z.string().trim().min(1).max(64),
  keys: z
    .array(z.string().trim().min(1).max(32))
    .min(1, "Pick at least one person.")
    .max(500, "Send 500 people or fewer at a time."),
});
export type SendImportInput = z.output<typeof sendImportSchema>;
