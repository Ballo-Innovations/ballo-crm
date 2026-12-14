// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma.

import { Role } from "@prisma/client";
import { z } from "zod";

import { parseMajorAmount } from "@/lib/money";

// ---------- Users & Roles (E8-01) ----------

export const ROLE_OPTIONS = Object.values(Role);

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  REP: "Sales rep",
  MARKETING: "Marketing",
  LEGAL: "Legal",
  READONLY: "Read only",
};

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

const role = z.enum(Role, { error: "Pick a role." });

/** Add a user. The admin sets a first password and passes it on; it is stored hashed. */
export const newUserSchema = z.object({
  name: z
    .string({ error: "Enter the person's name." })
    .trim()
    .min(1, "Enter the person's name.")
    .max(120, "Keep it under 120 characters."),
  email: z
    .string({ error: "Enter a valid email, like name@company.zm." })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Enter a valid email, like name@company.zm." })),
  role,
  // A team id, or a team name that is created when new (E18-02).
  teamId: z.preprocess(blankToNull, z.string().max(64, "Keep the team short.").nullable()),
  password: z
    .string({ error: "Use at least 10 characters." })
    .min(10, "Use at least 10 characters.")
    .max(200, "Keep it under 200 characters."),
});

export type NewUserInput = z.output<typeof newUserSchema>;

/** Change a user's role, or deactivate / reactivate them. */
export const userChangeSchema = z
  .object({
    role: role.optional(),
    active: z
      .preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean())
      .optional(),
  })
  .refine((v) => v.role !== undefined || v.active !== undefined, "Nothing to change.");

export type UserChange = z.output<typeof userChangeSchema>;

export type UserRow = {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** The team's id (E18-02) and its name, for showing. */
  teamId: string | null;
  team: string | null;
  active: boolean;
  createdAt: Date;
};

// ---------- Audit log (E8-02) ----------

export const AUDIT_PAGE_SIZE = 25;

export type AuditParams = {
  /** Part of a record id. */
  q: string;
  entity: string[];
  actor: string[];
  /** Lusaka calendar days, YYYY-MM-DD, both inclusive. */
  from: string | null;
  to: string | null;
  page: number;
};

export type AuditJson = Record<string, unknown> | null;

export type AuditRow = {
  id: string;
  at: Date;
  actorId: string | null;
  actor: string | null;
  entity: string;
  entityId: string;
  action: string;
  before: AuditJson;
  after: AuditJson;
};

export type AuditResult = {
  rows: AuditRow[];
  total: number;
  page: number;
  pageCount: number;
  entities: string[];
  actors: { id: string; name: string }[];
};

// ---------- API keys (E8-03) ----------

/** Make a key for yourself, or (an admin) for another user whose role it then carries. */
export const newApiKeySchema = z.object({
  name: z
    .string({ error: 'Name the key, like "ERP sync".' })
    .trim()
    .min(1, 'Name the key, like "ERP sync".')
    .max(80, "Keep the name under 80 characters."),
  userId: z.preprocess(blankToNull, z.string().max(40).nullable().optional()),
});

export type ApiKeyRow = {
  id: string;
  name: string;
  userId: string;
  owner: string;
  ownerRole: Role;
  lastUsed: Date | null;
  createdAt: Date;
};

// ---------- Data protection (E8-05) ----------

export const consentSchema = z.object({
  consent: z.preprocess(
    (v) => (v === "true" ? true : v === "false" ? false : v),
    z.boolean({ error: "Say yes or no." }),
  ),
});

/** What "Export" hands over: the account's personal and commercial data, as JSON. */
export type AccountExport = {
  exportedAt: string;
  account: Record<string, unknown>;
  contacts: Record<string, unknown>[];
  opportunities: Record<string, unknown>[];
  contracts: Record<string, unknown>[];
  /** E13-46: leads about the account or its people, with evidence and messages. */
  leads: Record<string, unknown>[];
  /** E15-06: the files on the account and its deals, listed (names and sizes, not contents). */
  files: Record<string, unknown>[];
  /** E21-15, E21-16: what the account agreed to pay, what it paid and what it was billed. */
  pledges: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  invoices: Record<string, unknown>[];
};

/** The text erased contacts keep in place of their name (security doc, "Data protection"). */
export const ERASED_NAME = "Erased";

/** Shown on the Data protection page. */
export const RETENTION_DAYS = 2555;

// ---------- Product catalogue (first-run audit) ----------

const text = (message: string, max: number) =>
  z.string({ error: message }).trim().min(1, message).max(max, `Keep it under ${max} characters.`);

/**
 * Add or edit a product. The list price is typed a year in the main unit of the organisation's
 * currency; the mutation stores it as minor units (E12-16).
 */
export const productInputSchema = z.object({
  code: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    z
      .string({ error: "Enter a short code, like VOICE." })
      .regex(/^[A-Z0-9_]{2,16}$/, "Use 2 to 16 letters, digits or _, like VOICE."),
  ),
  name: text("Enter the product name.", 80),
  category: text("Enter a category, like Connectivity.", 40),
  listPrice: z.preprocess(
    parseMajorAmount,
    z
      .number({ error: "Enter the list price a year, like 48,000." })
      .min(0, "Enter the list price a year, like 48,000.")
      .max(1e11, "That price is too large."),
  ),
});

export type ProductRow = { code: string; name: string; category: string; listPrice: number };
