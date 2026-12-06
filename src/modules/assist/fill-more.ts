// assist module - Fill for the account, contact, engagement, quote and invite forms (design
// system, "AI input modes on forms"). Brutus reads the text (each value quoted from it); the
// rules in service.ts read what they can when Brutus is off, out of allowance or fails. Brutus's
// values win over the rules'. Nothing is saved: the values go back to the form.

import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import type { ExtractionDeps } from "@/lib/extraction-client";
import { extractStructured } from "@/lib/llm";
import type { RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter } from "@/lib/rbac";

import {
  matchOption,
  mergeFill,
  parseCloseDate,
  rulesFillMore,
  TOWNS,
  type FillMoreContext,
} from "./service";
import type { FillResult } from "./types";

type MoreForm = "account" | "contact" | "engagement" | "quote" | "invite";

const text = (description: string) => z.string().describe(description).optional();
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Team keys the form already knows ("lusaka,copperbelt"): people's teams are free-text keys. */
function teamKeys(raw: string | undefined): { id: string; name: string }[] {
  return (raw ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t && t.length <= 40)
    .slice(0, 50)
    .map((t) => ({ id: t, name: t }));
}

async function contextFor(
  user: RbacUser,
  form: MoreForm,
  accountId?: string,
  knownTeams?: string,
): Promise<FillMoreContext> {
  const db = tenantDb(user.organisationId);
  const now = new Date();
  const needAccounts = form === "engagement";
  const [accounts, catalogue, teams] = await Promise.all([
    needAccounts
      ? db.account.findMany({
          where: { ...accountReadFilter(user), ...(accountId ? { id: accountId } : {}) },
          select: {
            id: true,
            name: true,
            contacts: { select: { id: true, firstName: true, lastName: true }, take: 200 },
            opportunities: { select: { id: true, name: true }, take: 200 },
          },
          orderBy: { name: "asc" },
          take: 1000,
        })
      : Promise.resolve([]),
    form === "quote" || form === "engagement"
      ? db.product.findMany({ select: { code: true, name: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
    form === "invite"
      ? db.team.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
      : Promise.resolve([]),
  ]);
  return {
    now,
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      contacts: a.contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim() })),
      opportunities: a.opportunities,
    })),
    catalogue,
    teams: [...teams.map((t) => ({ id: t.name, name: t.name })), ...teamKeys(knownTeams)].filter(
      (t, i, all) => all.findIndex((x) => x.id === t.id) === i,
    ),
  };
}

function schemaFor(form: MoreForm, ctx: FillMoreContext) {
  switch (form) {
    case "account":
      return z.object({
        name: text("The company's name as written"),
        website: text("The company's website or domain"),
        city: text("The town or city the company is in"),
        employees: z.number().describe("How many staff or employees").optional(),
        sites: z.number().describe("How many sites, depots, branches or offices").optional(),
      });
    case "contact":
      return z.object({
        fullName: text("The person's full name"),
        title: text("Their job title"),
        email: text("Their email"),
        phone: text("Their phone number"),
        stance: z
          .enum(["supporter", "neutral", "sceptic"])
          .describe("How they feel about us, only when the text says")
          .optional(),
      });
    case "engagement":
      return z.object({
        what: z
          .enum(["meeting", "demo", "event", "tour"])
          .describe("What happened: a meeting, a product demo, an event, or a data-centre tour")
          .optional(),
        accountName: text("The customer company"),
        person: text("The customer's person who was there"),
        deal: text("The deal it was about"),
        when: text("When it happened, as written"),
        title: text("A short title of what happened, in the text's words"),
      });
    case "quote":
      return z.object({
        products:
          ctx.catalogue.length > 0
            ? z
                .array(z.enum(ctx.catalogue.map((p) => p.code) as [string, ...string[]]))
                .describe("Product codes the text asks for")
                .optional()
            : z.array(z.string()).optional(),
        quantity: z.number().describe("How many units, links or sites").optional(),
        termMonths: z.number().describe("The term in months (3 years is 36)").optional(),
        discountPercent: z.number().describe("The discount as a percentage").optional(),
        validUntil: text("Until when the quote is valid, as written"),
      });
    case "invite":
      return z.object({
        name: text("The person's full name"),
        email: text("Their email"),
        role: z
          .enum(["admin", "manager", "rep", "marketing", "legal", "read only"])
          .describe("Their role in the CRM")
          .optional(),
        team: text("The team they join"),
      });
  }
}

const ROLE: Record<string, string> = {
  admin: "ADMIN",
  manager: "MANAGER",
  rep: "REP",
  marketing: "MARKETING",
  legal: "LEGAL",
  "read only": "READONLY",
};
const WHAT: Record<string, string> = {
  meeting: "MEETING",
  demo: "DEMO",
  event: "EVENT",
  tour: "DC_TOUR",
};

/** Brutus's values as the form's fields. Only values that match the form's options are kept. */
function aiFields(
  form: MoreForm,
  v: Record<string, unknown>,
  ctx: FillMoreContext,
  rules: Record<string, string>,
): Record<string, string> {
  const ai: Record<string, string> = {};
  const set = (k: string, value: unknown, max = 200) => {
    const s = typeof value === "number" ? String(value) : str(value);
    if (s) ai[k] = s.slice(0, max);
  };
  if (form === "account") {
    set("name", v.name);
    set(
      "website",
      str(v.website)
        .replace(/^https?:\/\//, "")
        .replace(/\/$/, ""),
    );
    const town = TOWNS.find((t) => t.toLowerCase() === str(v.city).toLowerCase());
    set("city", town ?? v.city, 80);
    if (typeof v.employees === "number" && v.employees > 0)
      set("employees", Math.round(v.employees));
    if (typeof v.sites === "number" && v.sites > 0) set("sites", Math.round(v.sites));
  } else if (form === "contact") {
    const [first, ...rest] = str(v.fullName).split(/\s+/);
    if (first) ai.firstName = first;
    if (rest.length) ai.lastName = rest.join(" ");
    set("title", v.title);
    set("email", v.email);
    set("phone", v.phone);
    if (v.stance) ai.stance = str(v.stance) === "sceptic" ? "SKEPTIC" : str(v.stance).toUpperCase();
    const fromTitle = rulesFillMore("contact", str(v.title), ctx).influence;
    if (fromTitle) ai.influence = fromTitle;
  } else if (form === "engagement") {
    if (v.what) ai.type = WHAT[str(v.what)] ?? "";
    const accountId = str(v.accountName)
      ? matchOption(str(v.accountName), ctx.accounts)
      : rules.accountId;
    const account = ctx.accounts.find((a) => a.id === accountId);
    if (account) {
      ai.accountId = account.id;
      const person = str(v.person);
      const contact = person
        ? account.contacts.find(
            (c) =>
              c.name.toLowerCase().includes(person.toLowerCase()) ||
              person.toLowerCase().includes(c.name.split(" ")[0]!.toLowerCase()),
          )
        : null;
      if (contact) ai.contactId = contact.id;
      const deal = str(v.deal) ? matchOption(str(v.deal), account.opportunities) : null;
      if (deal) ai.opportunityId = deal;
    }
    set("title", v.title, 120);
  } else if (form === "quote") {
    const codes = Array.isArray(v.products)
      ? (v.products as string[]).filter((c) => ctx.catalogue.some((p) => p.code === c))
      : [];
    if (codes.length) {
      const prior = rules.lines
        ? (JSON.parse(rules.lines) as { productCode: string; quantity: string }[])
        : [];
      ai.lines = JSON.stringify(
        codes.map((code) => ({
          productCode: code,
          quantity: String(
            typeof v.quantity === "number"
              ? Math.max(1, Math.round(v.quantity))
              : (prior.find((p) => p.productCode === code)?.quantity ?? "1"),
          ),
          termMonths: String(
            typeof v.termMonths === "number" ? Math.max(1, Math.round(v.termMonths)) : 12,
          ),
          ...(typeof v.discountPercent === "number" && v.discountPercent > 0
            ? { discountPct: String(v.discountPercent) }
            : {}),
        })),
      );
    }
    const until = str(v.validUntil) ? parseCloseDate(str(v.validUntil), ctx.now) : null;
    if (until) ai.validUntil = until;
  } else {
    set("name", v.name);
    set("email", v.email);
    if (v.role) ai.role = ROLE[str(v.role)] ?? "";
    const team = str(v.team) ? matchOption(str(v.team), ctx.teams) : null;
    if (team) ai.teamId = team;
  }
  for (const k of Object.keys(ai)) if (!ai[k]) delete ai[k];
  return ai;
}

/** Form values from text for one of the forms above. Never throws for Brutus trouble. */
export async function fillMore(
  user: RbacUser,
  form: MoreForm,
  source: string,
  context: Record<string, string> = {},
  deps: Partial<ExtractionDeps> = {},
): Promise<FillResult> {
  const ctx = await contextFor(user, form, context.accountId, context.teams);
  const rules = rulesFillMore(form, source, ctx);
  const refId = `assist:${form}:${createHash("sha256").update(source).digest("hex").slice(0, 16)}`;
  const out = await extractStructured(
    user.organisationId,
    { kind: `assist-${form}`, schema: schemaFor(form, ctx), source, refId },
    deps,
  );
  const ai = out ? aiFields(form, out.values as Record<string, unknown>, ctx, rules) : {};
  if (form === "engagement" && context.accountId && !ai.accountId) ai.accountId = context.accountId;
  return { values: mergeFill(rules, ai), source: Object.keys(ai).length ? "brutus" : "rules" };
}
