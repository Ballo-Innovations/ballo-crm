// onboarding module - writes. Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { fetchTransport, generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps, Transport } from "@/lib/narrative-client";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { productsError, saveLeadProfile } from "@/modules/lead-profile/mutations";
import { catalogueOf } from "@/modules/lead-profile/queries";
import { resolveSectors, unknownProducts } from "@/modules/lead-profile/service";
import { addConfirmedRules } from "@/modules/intelligence/rules/mutations";
import { ruleReferences } from "@/modules/intelligence/rules/queries";
import { ruleReferenceErrors } from "@/modules/intelligence/rules/service";
import type { RuleReferences } from "@/modules/intelligence/rules/types";
import { saveStageSettings } from "@/modules/pipeline/mutations";
import { hasMoneyRecorded } from "@/modules/organisations/queries";
import { currencyChangeRefusal } from "@/modules/organisations/service";
import { getMainStageConfig, getStageConfig } from "@/modules/pipeline/queries";
import { keepStageKeysByName } from "@/modules/pipeline/service";
import { applyProposedSectors } from "@/modules/sectors/mutations";
import { listSectorOptions } from "@/modules/sectors/queries";
import { organisationPlan, storeDashboardKpis, storeIndustrySettings } from "@/lib/organisation";
import { customFieldLimit } from "@/lib/plans";
import { cleanDashboardKeys, isKpiKey } from "@/modules/dashboards/kpis";
import { createCustomField } from "@/modules/customfields/mutations";
import { isPackKey, matchPack, packFor } from "@/modules/industry/service";

import { acceptChatReply, acceptSetupReply, buildSetupPrompt, templateSetup } from "./service";
import {
  businessProfileSchema,
  onboardingSchema,
  setupSchema,
  type Setup,
  type SetupDraft,
} from "./types";

export const SETUP_KIND = "ONBOARDING_SETUP";
/** A whole setup takes Brutus longer than a sentence does; after this the template is shown. */
const SETUP_TIMEOUT_MS = 20_000;
/** A turn of the setup chat waits a little longer: it may carry a website's text. */
const CHAT_TIMEOUT_MS = 30_000;

async function organisationOf(user: SessionUser) {
  const org = await platformDb.organisation.findUnique({
    where: { id: user.organisationId },
    select: {
      id: true,
      name: true,
      industry: true,
      onboardedAt: true,
      currency: true,
      timeZone: true,
    },
  });
  if (!org) throw new AppError("NOT_FOUND", "That organisation isn't available.");
  return org;
}

/**
 * Step 1 of onboarding (ADMIN only): keeps the company's description of its business and asks
 * Brutus to draft the pipeline stages and a starter product list from it. Brutus only drafts:
 * nothing is saved to the pipeline or the catalogue until the admin confirms
 * (`completeOnboarding`). A reply that fails `acceptSetupReply`, a timeout or a missing key
 * gives the standard template; this never throws for a Brutus failure.
 */
export async function draftSetup(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<SetupDraft> {
  assertCan(user, "admin.manage");
  const input = parseInput(businessProfileSchema, raw);
  const { industry } = input;
  const org = await organisationOf(user);
  // E12-16: the currency and time zone picked on this step. Amounts are not converted, so the
  // same rule as Settings applies if money is somehow recorded already.
  const currency = input.currency ?? org.currency;
  const timeZone = input.timeZone ?? org.timeZone;
  const refusal = currencyChangeRefusal({
    from: org.currency,
    to: currency,
    hasMoney: currency !== org.currency && (await hasMoneyRecorded(org.id)),
    confirmed: false,
  });
  if (refusal) throw new AppError("VALIDATION", refusal, { currency: refusal });
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: org.id,
      action: "UPDATE",
      before: { industry: org.industry, currency: org.currency, timeZone: org.timeZone },
      after: { industry, currency, timeZone },
    },
    () =>
      platformDb.organisation.update({
        where: { id: org.id },
        data: { industry, currency, timeZone },
      }),
  );

  // E20-08: the pack the admin picked, or the one their description suggests.
  const pack = input.pack && isPackKey(input.pack) ? input.pack : matchPack(industry);
  const fallback = JSON.stringify(templateSetup(pack));
  const prompt = buildSetupPrompt({ company: org.name, industry, currency, pack });
  const out = await generateNarrativeResult(
    org.id,
    {
      kind: SETUP_KIND,
      refId: org.id,
      prompt,
      task: { kind: "structured", name: "workspace-setup", instructions: prompt },
      fallback,
      accept: (reply) => acceptSetupReply(reply, currency, industry),
    },
    { timeoutMs: SETUP_TIMEOUT_MS, ...deps },
    { everyPlan: true },
  );
  // The cache holds text this module wrote; parse it again all the same, and fall back if not.
  const parsed = setupSchema.safeParse(safeJson(out.text));
  if (out.template || !parsed.success) return { setup: templateSetup(pack), source: "template" };
  // A pack the admin picked themselves wins over Brutus's base; the words stay Brutus's.
  const setup = parsed.data;
  if (input.pack && isPackKey(input.pack) && setup.profile) {
    setup.profile = { ...setup.profile, pack: input.pack };
  }
  return { setup, source: "ai" };
}

/**
 * The real transport, saying why when Brutus refuses a setup call: its own error text and how
 * long the prompt was. The client's log only gives the status, which is not enough to fix one.
 */
const explainingTransport: Transport = async (call) => {
  const res = await fetchTransport(call);
  if (res.status < 200 || res.status >= 300) {
    process.stderr.write(
      `[llm] ${SETUP_KIND}: Brutus answered ${res.status} to a prompt of ${JSON.stringify(call.body).length} characters: ${JSON.stringify(res.body ?? null).slice(0, 400)}\n`,
    );
  }
  return res;
};

/**
 * The setup chat's call to Brutus: one prompt (a first draft, or the setup so far with a change
 * to make), one whole setup back. Every plan gets it, like the wizard's draft before it.
 * Null, never a throw, when Brutus is not there, is slow, or sends something `acceptChatReply`
 * refuses: the chat then falls back to its rules.
 */
export async function brutusSetup(
  org: { id: string; currency: string },
  prompt: string,
  description: string,
  deps: Partial<NarrativeDeps> = {},
): Promise<{ setup: Setup; say?: string } | null> {
  const out = await generateNarrativeResult(
    org.id,
    {
      kind: SETUP_KIND,
      refId: org.id,
      prompt,
      task: { kind: "structured", name: "workspace-setup", instructions: prompt },
      fallback: "",
      accept: (reply) => acceptChatReply(reply, org.currency, description),
    },
    { timeoutMs: CHAT_TIMEOUT_MS, transport: explainingTransport, ...deps },
    { everyPlan: true },
  );
  if (out.template) return null;
  const json = safeJson(out.text);
  if (typeof json !== "object" || json === null) return null;
  const { setup, say } = json as { setup?: unknown; say?: unknown };
  const parsed = setupSchema.safeParse(setup);
  if (!parsed.success) return null;
  return { setup: parsed.data, ...(typeof say === "string" ? { say } : {}) };
}

/**
 * The dashboard figures a setup named by name (E21-03), as the keys the dashboard stores, now
 * that its stages and groups are saved and have keys. One whose stage, group or product is not
 * there is dropped.
 */
async function storedFigures(db: ReturnType<typeof tenantDb>, figures: readonly string[]) {
  const [stages, sectors, products] = await Promise.all([
    getStageConfig(db),
    listSectorOptions(db),
    catalogueOf(db),
  ]);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const keys: string[] = [];
  for (const figure of figures) {
    const at = figure.indexOf(":");
    if (at < 0) {
      if (isKpiKey(figure)) keys.push(figure);
      continue;
    }
    const type = figure.slice(0, at);
    const ref = figure.slice(at + 1);
    if (type === "stage") {
      const hit = stages.find((s) => same(s.name, ref));
      if (hit) keys.push(`stage:${hit.stage}`);
    } else if (type === "group") {
      const hit = sectors.find((s) => same(s.name, ref));
      if (hit) keys.push(`sector:${hit.key}`);
    } else if (type === "offer") {
      const hit = products.find((p) => same(p.code, ref));
      if (hit) keys.push(`product:${hit.code}`);
    }
  }
  return cleanDashboardKeys(keys);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The last step (ADMIN only): saves the stage settings, the sectors (E12-15), the starter products and the lead
 * profile (E13-45) the admin confirmed, and marks the organisation as set up. Products already in
 * the catalogue with the same code are updated, so running it twice changes nothing. The profile
 * may only name products from this setup or the catalogue; it is checked before anything is
 * saved. Audited.
 */
export async function completeOnboarding(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<Setup> {
  assertCan(user, "admin.manage");
  const { leadProfile, pack: pickedPack, profile, ...setup } = parseInput(onboardingSchema, raw);
  // E20-13: the profile the admin confirmed; else, the pack alone (E20-08) with its own words.
  const pack = profile?.pack ?? pickedPack;
  if ([pickedPack, profile?.pack].some((p) => p !== undefined && !isPackKey(p))) {
    throw new AppError("VALIDATION", "Pick an industry from the list.", {
      pack: "Pick an industry from the list.",
    });
  }
  const org = await organisationOf(user);
  const db = tenantDb(org.id);
  if (leadProfile) {
    const known = [
      ...setup.products.map((p) => p.code),
      ...(await catalogueOf(db)).map((p) => p.code),
    ];
    const unknown = unknownProducts(leadProfile.profile.products, known);
    if (unknown.length) throw productsError(unknown, "leadProfile.profile.products");
    // Its sectors are named from this setup's sectors (by name) or the organisation's own.
    const sectorChoices = [
      ...(await listSectorOptions(db)),
      ...(setup.sectors ?? []).map((name) => ({ key: name, name })),
    ];
    const fields: Record<string, string> = {};
    for (const field of ["sectors", "excludedSectors"] as const) {
      const bad = resolveSectors(leadProfile.profile[field], sectorChoices).unknown;
      if (bad.length)
        fields[`leadProfile.profile.${field}`] = `${bad.join(", ")}: pick sectors from your list.`;
    }
    if (Object.keys(fields).length) {
      throw new AppError("VALIDATION", "Check the highlighted fields.", fields);
    }
  }

  // The rules it kept (E12-20) may name only products it is saving or already has: checked
  // before anything is written, so a refused setup saves nothing.
  const rules = setup.rules ?? [];
  if (rules.length) {
    const refs = await ruleReferences(db);
    const withSetup: RuleReferences = {
      ...refs,
      productCodes: new Set([...refs.productCodes, ...setup.products.map((p) => p.code)]),
      categories: new Set([...refs.categories, ...setup.products.map((p) => p.category)]),
    };
    rules.forEach((rule, i) => {
      const first = Object.values(ruleReferenceErrors(rule, withSetup))[0];
      if (first) {
        throw new AppError("VALIDATION", `Recommendation rule ${i + 1}: ${first}`, {
          [`rules.${i}`]: first,
        });
      }
    });
  }

  // E21-04: the custom fields it kept, less any it already has (finishing twice adds none),
  // within the plan's limit: checked before anything is written.
  const existingFields = await db.customFieldDef.findMany({
    select: { entity: true, label: true },
  });
  const newFields = (setup.customFields ?? []).filter(
    (f) =>
      !existingFields.some(
        (e) => e.entity === f.entity && e.label.toLowerCase() === f.label.toLowerCase(),
      ),
  );
  const fieldLimit = customFieldLimit((await organisationPlan(org.id)) ?? "STARTER");
  if (fieldLimit !== null && existingFields.length + newFields.length > fieldLimit) {
    const message = `Your plan allows ${fieldLimit} custom fields. Keep fewer, or add them later in Settings.`;
    throw new AppError("VALIDATION", message, { customFields: message });
  }

  // A drafted stage named like one the organisation already has keeps that stage (E12-17), so
  // confirming again changes nothing and deals stay where they are.
  await saveStageSettings(user, keepStageKeysByName(await getMainStageConfig(db), setup.stages));
  // The sectors it confirmed (E12-15): matching ones keep their key, unused ones go.
  if (setup.sectors) await applyProposedSectors(user, setup.sectors);
  const saved = await withAudit<Setup>(
    {
      actor: user,
      entity: "Organisation",
      entityId: org.id,
      action: "UPDATE",
      before: { onboarded: org.onboardedAt !== null },
      after: {
        onboarded: true,
        products: setup.products.map((p) => p.code),
        pack,
        profile,
        kpis: setup.kpis,
      },
    },
    async () => {
      for (const { code, ...product } of setup.products) {
        await db.product.upsert({
          where: { organisationId_code: { organisationId: org.id, code } },
          update: product,
          create: { code, ...product },
        });
      }
      // Added once: an organisation that already has rules keeps them (E12-20).
      await addConfirmedRules(user, rules);
      // E20-08: the pack it confirmed, with that pack's words and switched-off features.
      if (profile) {
        await storeIndustrySettings(org.id, {
          industryPack: profile.pack,
          ...(profile.serves ? { serves: profile.serves } : {}),
          ...(profile.goalUnit !== undefined ? { goalUnit: profile.goalUnit } : {}),
          vocabulary: profile.vocabulary,
          disabledFeatures: profile.disabledFeatures,
        });
      } else if (pack) {
        await storeIndustrySettings(org.id, {
          industryPack: pack,
          vocabulary: {},
          disabledFeatures: [...packFor(pack).disabledFeatures],
        });
      }
      // E21-03: the dashboard figures it kept; left out, the pack's default stands.
      const figures = setup.figures?.length ? await storedFigures(db, setup.figures) : [];
      if (figures.length) await storeDashboardKpis(org.id, figures);
      else if (setup.kpis?.length) await storeDashboardKpis(org.id, setup.kpis);
      await platformDb.organisation.update({
        where: { id: org.id },
        data: { onboardedAt: org.onboardedAt ?? now },
      });
      return setup;
    },
  );
  if (leadProfile) await saveLeadProfile(user, leadProfile.profile, leadProfile.origin);
  for (const field of newFields) await createCustomField(user, field);
  return saved;
}

/** "Skip for now" (ADMIN only): the organisation keeps the standard stages and no products. */
export async function skipOnboarding(user: SessionUser, now: Date = new Date()): Promise<void> {
  assertCan(user, "admin.manage");
  const org = await organisationOf(user);
  if (org.onboardedAt) return;
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: org.id,
      action: "UPDATE",
      before: { onboarded: false },
      after: { onboarded: true, skipped: true },
    },
    () => platformDb.organisation.update({ where: { id: org.id }, data: { onboardedAt: now } }),
  );
}
