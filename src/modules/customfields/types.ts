// customfields module - types (E18-03): fields an admin adds to leads, accounts, contacts and
// deals. Values live in each record's `customFields` JSON, keyed by the field's `key`.

import { CustomFieldEntity, CustomFieldType } from "@prisma/client";
import { z } from "zod";

export const CF_ENTITIES = Object.values(CustomFieldEntity);
export const CF_TYPES = Object.values(CustomFieldType);

export const CF_ENTITY_LABEL: Record<CustomFieldEntity, { one: string; many: string }> = {
  LEAD: { one: "lead", many: "Leads" },
  ACCOUNT: { one: "account", many: "Accounts" },
  CONTACT: { one: "contact", many: "Contacts" },
  OPPORTUNITY: { one: "deal", many: "Deals" },
};

/** The URL word for each record type (`?tab=fields&ft=deals`). */
export const CF_ENTITY_PARAM: Record<CustomFieldEntity, string> = {
  LEAD: "leads",
  ACCOUNT: "accounts",
  CONTACT: "contacts",
  OPPORTUNITY: "deals",
};

export const CF_TYPE_LABEL: Record<CustomFieldType, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  SELECT: "Single choice",
  BOOLEAN: "Yes or no",
};

/** A stored value: text, a number, a date as YYYY-MM-DD, a choice, or yes/no. */
export type CustomValue = string | number | boolean;
export type CustomValues = Record<string, CustomValue>;

/** A field definition as the forms, lists and rules see it. */
export type FieldDef = {
  id: string;
  entity: CustomFieldEntity;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  order: number;
  active: boolean;
};

export const LABEL_MAX = 60;
export const TEXT_MAX = 500;
export const OPTIONS_MAX = 30;

/** Filter values that are not a choice: a field left blank, or one with any value. */
export const BLANK = "__blank";
export const HAS_VALUE = "__set";

/** Choices typed one per line (the form) or sent as a list (the API). */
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

const label = z
  .string()
  .trim()
  .min(1, "Name the field.")
  .max(LABEL_MAX, `Keep the name under ${LABEL_MAX} characters.`);

function choicesCheck(
  v: { type?: CustomFieldType; options?: string[] },
  ctx: z.RefinementCtx,
): void {
  if (v.type !== "SELECT" || !v.options) return;
  if (v.options.length < 2) {
    ctx.addIssue({ code: "custom", path: ["options"], message: "Give at least two choices." });
  }
  const lower = v.options.map((o) => o.toLowerCase());
  if (new Set(lower).size !== lower.length) {
    ctx.addIssue({ code: "custom", path: ["options"], message: "Each choice only once." });
  }
}

export const defInputSchema = z
  .object({
    entity: z.enum(CustomFieldEntity, { message: "Pick the record type." }),
    label,
    type: z.enum(CustomFieldType, { message: "Pick a type." }),
    required: flag.optional().default(false),
    options: optionsInput.optional().default([]),
  })
  .superRefine(choicesCheck);
export type DefInput = z.output<typeof defInputSchema>;

/** A change to a field. Its type and key never change: stored values depend on them. */
export const defChangeSchema = z.object({
  label: label.optional(),
  required: flag.optional(),
  active: flag.optional(),
  options: optionsInput.optional(),
});
export type DefChange = z.output<typeof defChangeSchema>;

export type FieldRow = FieldDef & {
  /** Records of this type with a value in the field. */
  used: number;
};

export type CustomFieldsView = {
  entity: CustomFieldEntity;
  fields: FieldRow[];
  /** Fields across all record types and the plan's limit (null = no limit). */
  total: number;
  limit: number | null;
};

/**
 * `customFields` on a record's create/update body (the API): values keyed by field key. Only
 * its shape is checked here; each value is checked against its field by `customValuesFor`.
 */
export const customFieldsInput = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .optional()
  .describe(
    "Values for the organisation's custom fields, keyed by field key (GET /custom-fields). Null clears one.",
  );

/** What a record list filters by: field key to the values picked (OR within a field). */
export type CustomFilter = Record<string, string[]>;
