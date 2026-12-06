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
import { saveStageSettings } from "@/modules/pipeline/mutations";
import { getStageConfig } from "@/modules/pipeline/queries";
import { keepStageKeysByName } from "@/modules/pipeline/service";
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

import { getIndustrySettings } from "./queries";
import { isPackKey, packFor, packStages } from "./service";
import {
  applyDraftSchema,
  applyPackSchema,
  draftProfileSchema,
  industrySettingsSchema,
  type IndustrySettings,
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
): Promise<{ stages: boolean; sectors: boolean }> {
  assertCan(user, "admin.manage");
  const input = parseInput(applyPackSchema, raw);
  assertPack(input.pack);
  if (!input.stages && !input.sectors) {
    throw new AppError("VALIDATION", "Pick the stages, the sectors or both.");
  }
  const pack = packFor(input.pack);
  if (input.stages) {
    const current = await getStageConfig(tenantDb(user.organisationId));
    await saveStageSettings(user, keepStageKeysByName(current, packStages(pack)));
  }
  if (input.sectors) await applyProposedSectors(user, [...pack.sectors]);
  return { stages: input.stages, sectors: input.sectors };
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
    const current = await getStageConfig(tenantDb(user.organisationId));
    await saveStageSettings(user, keepStageKeysByName(current, input.stages));
  }
  if (input.sectors) await applyProposedSectors(user, input.sectors);
  return { stages: Boolean(input.stages), sectors: Boolean(input.sectors) };
}
