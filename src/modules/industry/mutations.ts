// industry module - writes (E20-07). Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { storeIndustrySettings } from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { saveStageSettings } from "@/modules/pipeline/mutations";
import { getStageConfig } from "@/modules/pipeline/queries";
import { keepStageKeysByName } from "@/modules/pipeline/service";
import { applyProposedSectors } from "@/modules/sectors/mutations";

import { getIndustrySettings } from "./queries";
import { isPackKey, packFor, packStages } from "./service";
import { applyPackSchema, industrySettingsSchema, type IndustrySettings } from "./types";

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
