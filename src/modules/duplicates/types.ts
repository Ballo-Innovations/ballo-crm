import { z } from "zod";

// duplicates module (E18-04) - likely duplicates among leads, contacts and accounts, and merging.

export const DUPLICATE_ENTITIES = ["LEAD", "CONTACT", "ACCOUNT"] as const;
export type DuplicateEntity = (typeof DUPLICATE_ENTITIES)[number];

export const ENTITY_LABEL: Record<DuplicateEntity, { one: string; many: string }> = {
  LEAD: { one: "lead", many: "Leads" },
  CONTACT: { one: "contact", many: "Contacts" },
  ACCOUNT: { one: "account", many: "Accounts" },
};

export type MatchRuleKey = "EMAIL" | "PHONE" | "NAME" | "DOMAIN";

/** A record as matching and the merge screen need it: its id, a title, a line, its fields. */
export type DupRecord = {
  id: string;
  title: string;
  subtitle: string;
  createdAt: Date;
  /** Where the record opens in the app. */
  href?: string;
  /** The fields a merge chooses between, as text for display. */
  fields: Record<string, string | null>;
  /** Raw inputs for the rules. */
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  website?: string | null;
};

export type DuplicatePair = {
  a: DupRecord;
  b: DupRecord;
  rules: MatchRuleKey[];
  /** 0 to 100: the rules' weights added up, capped. */
  score: number;
};

export type DuplicatesView = {
  entity: DuplicateEntity;
  pairs: DuplicatePair[];
  /** Field keys and labels, in the merge screen's order. */
  fieldLabels: { key: string; label: string }[];
};

export const mergeSchema = z.object({
  entity: z.enum(DUPLICATE_ENTITIES, { message: "Pick leads, contacts or accounts." }),
  keepId: z.string().min(1),
  mergeId: z.string().min(1),
  /** Per field, whose value to keep; anything not named keeps the kept record's value. */
  take: z.record(z.string(), z.enum(["keep", "merge"])).default({}),
});
export type MergeInput = z.infer<typeof mergeSchema>;

export type MergeResult = { keptId: string; mergedId: string; moved: Record<string, number> };
