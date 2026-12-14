// recordtypes module - types (E22, ADR-008): the kinds of record an organisation defines for
// itself (Policy, Property, Plot, Shipment) and their records. Enums come from Prisma.

import { CustomFieldType } from "@prisma/client";
import { z } from "zod";

import type { CustomValues } from "@/modules/customfields/types";
import type { NounKey } from "@/modules/industry/types";

/** The built-in records a record of an organisation's own type may be linked to. */
export const LINK_KEYS = ["account", "contact", "deal"] as const;
export type LinkKey = (typeof LINK_KEYS)[number];

/** The organisation's word for each link ("Household", "Member", "Journey"). */
export const LINK_NOUN: Record<LinkKey, NounKey> = {
  account: "account",
  contact: "contact",
  deal: "deal",
};

export const NAME_MAX = 40;
export const LABEL_MAX = 60;
export const RECORD_NAME_MAX = 120;
export const FIELDS_MAX = 30;
export const OPTIONS_MAX = 30;

/** One field of a record type. Its key and type never change: stored values depend on them. */
export type RecordField = {
  key: string;
  label: string;
  type: CustomFieldType;
  /** The choices of a SELECT field. */
  options: string[];
  required: boolean;
};

export type RecordTypeDef = {
  id: string;
  key: string;
  nameOne: string;
  nameMany: string;
  links: LinkKey[];
  fields: RecordField[];
  order: number;
  archived: boolean;
};

/** What the menu needs of a record type. */
export type RecordTypeNav = Pick<RecordTypeDef, "key" | "nameOne" | "nameMany">;

const name = (what: string) =>
  z
    .string({ error: `Enter the ${what}.` })
    .trim()
    .min(1, `Enter the ${what}.`)
    .max(NAME_MAX, `Keep it under ${NAME_MAX} characters.`)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} &'/-]*$/u, "Use letters, digits, spaces, & ' / or -.");

/** Choices typed one per line (the form) or sent as a list. */
const optionsInput = z.preprocess(
  (v) =>
    typeof v === "string"
      ? v
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
      : Array.isArray(v)
        ? v.map((s) => String(s).trim()).filter(Boolean)
        : [],
  z
    .array(z.string().max(LABEL_MAX, `Keep each choice under ${LABEL_MAX} characters.`))
    .max(OPTIONS_MAX, `Up to ${OPTIONS_MAX} choices.`),
);

const flag = z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean());

const fieldInputSchema = z.object({
  /** The key of a field the type already has; absent for a new one. */
  key: z.string().trim().max(60).optional(),
  label: z
    .string({ error: "Name the field." })
    .trim()
    .min(1, "Name the field.")
    .max(LABEL_MAX, `Keep the name under ${LABEL_MAX} characters.`),
  type: z.enum(CustomFieldType, { error: "Pick a type." }),
  options: optionsInput.optional().default([]),
  required: flag.optional().default(false),
});
export type FieldInput = z.output<typeof fieldInputSchema>;

/** Settings, Record types: a type is saved whole, with its links and fields. */
export const recordTypeInputSchema = z
  .object({
    nameOne: name("name for one"),
    nameMany: name("name for many"),
    links: z
      .array(z.enum(LINK_KEYS, { error: "Pick links from the list." }))
      .default([])
      .transform((l) => LINK_KEYS.filter((k) => l.includes(k))),
    fields: z.array(fieldInputSchema).max(FIELDS_MAX, `Up to ${FIELDS_MAX} fields.`).default([]),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.fields.forEach((f, i) => {
      const label = f.label.toLowerCase();
      if (label === "name") {
        ctx.addIssue({
          code: "custom",
          path: ["fields", i, "label"],
          message: "Every record already has a name. Pick another.",
        });
      } else if (seen.has(label)) {
        ctx.addIssue({
          code: "custom",
          path: ["fields", i, "label"],
          message: "Each field name only once.",
        });
      }
      seen.add(label);
      if (f.type !== "SELECT") return;
      const lower = f.options.map((o) => o.toLowerCase());
      if (f.options.length < 2) {
        ctx.addIssue({
          code: "custom",
          path: ["fields", i, "options"],
          message: "Give at least two choices.",
        });
      } else if (new Set(lower).size !== lower.length) {
        ctx.addIssue({
          code: "custom",
          path: ["fields", i, "options"],
          message: "Each choice only once.",
        });
      }
    });
  });
export type RecordTypeInput = z.output<typeof recordTypeInputSchema>;

/** Absent: the link is left as it is. Blank or null: the link is removed. */
const linkId = z
  .string()
  .max(60)
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v?.trim() || null));

/**
 * A record's own part of a save: its name and what it is linked to. Its field values post as
 * `cf.<key>` (or a `values` object) and are checked against the type's fields separately.
 */
export const recordInputSchema = z.object({
  name: z
    .string({ error: "Enter a name." })
    .trim()
    .min(1, "Enter a name.")
    .max(RECORD_NAME_MAX, `Keep the name under ${RECORD_NAME_MAX} characters.`),
  accountId: linkId.optional(),
  contactId: linkId.optional(),
  opportunityId: linkId.optional(),
});
export type RecordInput = z.output<typeof recordInputSchema>;

/** A linked built-in record, as a record's list row and drawer name it. */
export type LinkRef = { id: string; name: string };

export type RecordRow = {
  id: string;
  name: string;
  account: LinkRef | null;
  contact: LinkRef | null;
  opportunity: LinkRef | null;
  values: CustomValues;
  updatedAt: Date;
  /** Whether this user may change or delete it. */
  canEdit: boolean;
};

export type RecordListView = {
  type: RecordTypeDef;
  rows: RecordRow[];
  /** Records that match the search and filters, and all the user may see. */
  total: number;
  grandTotal: number;
  page: number;
  pages: number;
  q: string;
  /** The filters applied: field key to the values picked. */
  filter: Record<string, string[]>;
  /** Whether this user may add records of this type. */
  canAdd: boolean;
};

/** Settings, Record types: each type with how many records it holds, and the plan's limit. */
export type RecordTypeSettings = {
  types: (RecordTypeDef & { records: number })[];
  limit: number | null;
};

/** The records of one type linked to an account, a person or a deal. */
export type LinkedGroup = {
  type: RecordTypeNav & { links: LinkKey[]; fields: RecordField[] };
  records: RecordRow[];
  /** How a record added from that drawer is linked; null when the form has to ask. */
  addAs: { link: LinkKey; ref: LinkRef } | null;
};
export type LinkedView = { groups: LinkedGroup[]; canAdd: boolean };

/** What a link picker offers. */
export type LinkOption = { id: string; name: string; hint: string | null };

export const PAGE_SIZE = 25;
