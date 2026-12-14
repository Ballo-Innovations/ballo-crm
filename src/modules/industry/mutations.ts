// industry module - writes (E20-07). Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { addStarterRules } from "@/modules/automation/mutations";
import { createCustomField } from "@/modules/customfields/mutations";
import { rescoreOpenDeals } from "@/modules/intelligence/mutations";
import { createPipeline, saveStageSettings } from "@/modules/pipeline/mutations";
import { getMainStageConfig, getPipelines } from "@/modules/pipeline/queries";
import { keepStageKeysByName } from "@/modules/pipeline/service";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { createRecordType } from "@/modules/recordtypes/mutations";
import { createReport, shareReport } from "@/modules/reports/mutations";
import { addStarterTemplates } from "@/modules/templates/mutations";
import { applyProposedSectors } from "@/modules/sectors/mutations";
import { generateNarrativeResult } from "@/lib/llm";
import {
  getOrganisationLocale,
  organisationIndustryRow,
  storeIndustrySettings,
} from "@/lib/organisation";
import type { NarrativeDeps } from "@/lib/narrative-client";
import type { StageRow } from "@/modules/pipeline/types";
import { acceptSetupReply, buildSetupPrompt, templateSetup } from "@/modules/onboarding/service";
import { setupSchema } from "@/modules/onboarding/types";

import { templateProfile, type IndustryProfile } from "./profile";

import { kitFor, type KitPart, type PackKit } from "./kits";
import { getIndustrySettings } from "./queries";
import { isPackKey, packFor, packStages, scoringProfileFor } from "./service";
import {
  applyDraftSchema,
  applyPackSchema,
  draftProfileSchema,
  industrySettingsSchema,
  type IndustrySettings,
  type KitPartResult,
  type KitResult,
} from "./types";

function assertPack(key: string): void {
  if (!isPackKey(key)) {
    throw new AppError("VALIDATION", "Pick an industry from the list.", {
      pack: "Pick an industry from the list.",
    });
  }
}

/**
 * Settings, Industry & wording (ADMIN only): the pack, the words the organisation changed and
 * the features it switched off. Audited; the app's words change on the next page.
 */
export async function saveIndustrySettings(
  user: SessionUser,
  raw: unknown,
): Promise<IndustrySettings> {
  assertCan(user, "admin.manage");
  const input = parseInput(industrySettingsSchema, raw);
  assertPack(input.pack);
  const before = await getIndustrySettings(user.organisationId);
  const after: IndustrySettings = {
    pack: input.pack,
    serves: input.serves ?? before.serves,
    goalUnit: input.goalUnit === undefined ? before.goalUnit : input.goalUnit,
    description: before.description,
    overrides: input.vocabulary,
    disabledFeatures: input.disabledFeatures,
  };
  return withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { industry: before },
      after: { industry: after },
    },
    async () => {
      await storeIndustrySettings(user.organisationId, {
        industryPack: after.pack,
        serves: after.serves,
        goalUnit: after.goalUnit,
        vocabulary: after.overrides,
        disabledFeatures: after.disabledFeatures,
      });
      // E22-07: the pack and the switched-off features decide which score factors apply, so a
      // change to either rescores the open deals now, not at the next nightly run.
      const was = scoringProfileFor(before.pack, before.disabledFeatures);
      const now = scoringProfileFor(after.pack, after.disabledFeatures);
      if (was.off.join() !== now.off.join()) await rescoreOpenDeals(user.organisationId, now);
      return after;
    },
  );
}

/**
 * Settings, Industry & wording (ADMIN only): replaces the pipeline stages and/or the sectors
 * with the pack's. A stage named like one the organisation has keeps it; a stage that still holds
 * deals cannot go and the whole change is refused with the reason (as in Pipeline stages); a
 * sector in use is archived, not deleted. Each part is audited by its own module.
 */
export async function applyIndustryPack(
  user: SessionUser,
  raw: unknown,
): Promise<{ stages: boolean; sectors: boolean; kit: KitResult }> {
  assertCan(user, "admin.manage");
  const input = parseInput(applyPackSchema, raw);
  assertPack(input.pack);
  if (!input.stages && !input.sectors && input.kit.length === 0) {
    throw new AppError("VALIDATION", "Pick at least one part of the setup to apply.");
  }
  const pack = packFor(input.pack);
  if (input.stages) {
    // The pack's stages are the main pipeline's; any other pipeline keeps its own (E22-05).
    const current = await getMainStageConfig(tenantDb(user.organisationId));
    await saveStageSettings(user, keepStageKeysByName(current, packStages(pack)));
  }
  if (input.sectors) await applyProposedSectors(user, [...pack.sectors]);
  const kit = await applyPackKit(user, kitFor(pack.key), input.kit);
  return { stages: input.stages, sectors: input.sectors, kit };
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Adds one list of a kit, one item at a time. An item the organisation already has (`has`) is
 * left alone; the plan's limit (a FORBIDDEN from the module's own write) stops the rest and is
 * reported, never thrown, so the other parts still apply.
 */
async function addEach<T>(
  items: readonly T[],
  has: (item: T) => boolean,
  add: (item: T) => Promise<unknown>,
): Promise<KitPartResult> {
  const out: KitPartResult = { added: 0, skipped: 0, limited: false };
  for (const item of items) {
    if (has(item)) {
      out.skipped += 1;
      continue;
    }
    try {
      await add(item);
      out.added += 1;
    } catch (err) {
      if (err instanceof AppError && err.code === "FORBIDDEN") {
        out.limited = true;
        break;
      }
      if (err instanceof AppError && err.code === "CONFLICT") {
        out.skipped += 1;
        continue;
      }
      throw err;
    }
  }
  return out;
}

/**
 * E22-06 (ADR-010): adds the chosen parts of a pack's kit. Everything is created through its
 * own module's write, so each item has the same checks, plan limits and audit entry as one an
 * admin adds by hand. Safe to run again: what is already there by name is skipped, nothing is
 * changed or removed. Automations arrive switched off.
 */
export async function applyPackKit(
  user: SessionUser,
  kit: PackKit,
  parts: readonly KitPart[],
): Promise<KitResult> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const out: KitResult = {};

  if (parts.includes("recordTypes")) {
    const have = await db.recordType.findMany({ select: { nameOne: true, nameMany: true } });
    out.recordTypes = await addEach(
      kit.recordTypes,
      (t) => have.some((h) => sameName(h.nameMany, t.nameMany) || sameName(h.nameOne, t.nameOne)),
      (t) => createRecordType(user, t),
    );
  }

  if (parts.includes("customFields")) {
    const have = await db.customFieldDef.findMany({ select: { entity: true, label: true } });
    out.customFields = await addEach(
      kit.customFields,
      (f) => have.some((h) => h.entity === f.entity && sameName(h.label, f.label)),
      (f) => createCustomField(user, f),
    );
  }

  if (parts.includes("pipelines")) {
    const have = await getPipelines(db);
    out.pipelines = await addEach(
      kit.pipelines,
      (p) => have.some((h) => sameName(h.name, p.name)),
      async (p) => {
        const created = await createPipeline(user, { name: p.name });
        // A new pipeline starts with starter stages; the kit's replace them.
        await saveStageSettings(
          user,
          [
            ...p.stages.map((s) => ({ stage: null, name: s.name, probability: s.probability })),
            { stage: WON_STAGE, name: p.won, probability: 1 },
            { stage: LOST_STAGE, name: p.lost, probability: 0 },
          ],
          created.key,
        );
      },
    );
  }

  if (parts.includes("rules")) {
    const added = await addStarterRules(user, kit.rules);
    out.rules = { added, skipped: kit.rules.length - added, limited: false };
  }

  if (parts.includes("templates")) {
    const added = await addStarterTemplates(user, kit.templates);
    out.templates = { added, skipped: kit.templates.length - added, limited: false };
  }

  if (parts.includes("reports")) {
    const have = await db.savedReport.findMany({
      where: { OR: [{ ownerId: user.id }, { shared: true }] },
      select: { name: true },
    });
    out.reports = await addEach(
      kit.reports,
      (r) => have.some((h) => sameName(h.name, r.name)),
      async (r) => {
        const saved = await createReport(user, r);
        await shareReport(user, saved.id, true);
      },
    );
  }

  return out;
}

/** What Set up with Brutus drafts: nothing is saved until the admin saves or applies it. */
export type IndustryDraft = {
  profile: IndustryProfile;
  stages: StageRow[];
  sectors: string[];
  source: "ai" | "template";
};

/** A whole profile takes Brutus a while; after this the template is shown. */
const DRAFT_TIMEOUT_MS = 20_000;

/**
 * Settings, Set up with Brutus (ADMIN only, E20-14): Brutus drafts how the app should talk to
 * this organisation (kind, words, list labels, features) and its stages and sectors, from the
 * admin's description. Only drafts; never throws for a Brutus failure: the pack the description
 * suggests is the template.
 */
export async function draftIndustryProfile(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<IndustryDraft> {
  assertCan(user, "admin.manage");
  const { description } = parseInput(draftProfileSchema, raw);
  const [row, locale] = await Promise.all([
    organisationIndustryRow(user.organisationId),
    getOrganisationLocale(user.organisationId),
  ]);
  const template = (): IndustryDraft => {
    const profile = templateProfile(description);
    const setup = templateSetup(profile.pack);
    return { profile, stages: setup.stages, sectors: setup.sectors ?? [], source: "template" };
  };
  const prompt = buildSetupPrompt({
    company: row.name,
    industry: description,
    currency: locale.currency,
  });
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "ONBOARDING_SETUP",
      refId: `${user.organisationId}:industry`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: "",
      accept: (reply) => acceptSetupReply(reply, locale.currency, description),
    },
    { timeoutMs: DRAFT_TIMEOUT_MS, ...deps },
    { everyPlan: true },
  );
  if (out.template) return template();
  let json: unknown;
  try {
    json = JSON.parse(out.text);
  } catch {
    return template();
  }
  const parsed = setupSchema.safeParse(json);
  if (!parsed.success) return template();
  return {
    profile: parsed.data.profile
      ? {
          ...parsed.data.profile,
          serves: parsed.data.profile.serves ?? templateProfile(description).serves,
          goalUnit: parsed.data.profile.goalUnit ?? null,
        }
      : templateProfile(description),
    stages: parsed.data.stages,
    sectors: parsed.data.sectors ?? [],
    source: "ai",
  };
}

/**
 * Settings, Set up with Brutus (ADMIN only, E20-14): applies the drafted stages and/or sectors
 * the admin kept, as Start from a pack does: stages named the same keep their deals, sectors in
 * use are archived. Each part is audited by its own module.
 */
export async function applyIndustryDraft(
  user: SessionUser,
  raw: unknown,
): Promise<{ stages: boolean; sectors: boolean }> {
  assertCan(user, "admin.manage");
  const input = parseInput(applyDraftSchema, raw);
  if (!input.stages && !input.sectors) {
    throw new AppError("VALIDATION", "Pick the stages, the sectors or both.");
  }
  if (input.stages) {
    const current = await getMainStageConfig(tenantDb(user.organisationId));
    await saveStageSettings(user, keepStageKeysByName(current, input.stages));
  }
  if (input.sectors) await applyProposedSectors(user, input.sectors);
  return { stages: Boolean(input.stages), sectors: Boolean(input.sectors) };
}
