// journeys module - a journey from a sentence (E21-14). Brutus only drafts: the manager reads
// the journey back in the builder and saves it there. A reply that names a template, stage or
// status the organisation does not have is refused, never repaired; with no key, or when
// Brutus fails, the answer is "unavailable" and the builder is used by hand.

import "server-only";

import { Role } from "@prisma/client";
import { z } from "zod";

import type { SessionUser } from "@/lib/auth";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { getStageConfig } from "@/modules/pipeline/queries";
import { CHANNEL_LABEL } from "@/modules/templates/types";

import {
  buildJourneyPrompt,
  describeJourney,
  parseJourneyDraft,
  type DraftContext,
  type DraftJourney,
} from "./service";

const JOURNEY_MANAGERS: readonly Role[] = [Role.ADMIN, Role.MANAGER];
const DRAFT_TIMEOUT_MS = 15_000;

export const journeySentenceSchema = z.object({
  sentence: z
    .string({ error: "Say what the journey should do." })
    .trim()
    .min(10, "Say a little more: who enters, and what happens when.")
    .max(400, "Keep it under 400 characters."),
});

export type JourneyDraftResult =
  | { kind: "journey"; journey: DraftJourney; lines: string[] }
  | { kind: "cannot"; reason: string }
  | { kind: "unavailable" };

/** Drafts a journey from plain words. Nothing is saved here. Managers and admins. */
export async function draftJourneyFromWords(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<JourneyDraftResult> {
  assertRole(user, JOURNEY_MANAGERS);
  const { sentence } = parseInput(journeySentenceSchema, raw);
  const db = tenantDb(user.organisationId);
  const [templates, stages] = await Promise.all([
    db.messageTemplate.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      take: 60,
      select: { id: true, name: true, channel: true },
    }),
    getStageConfig(db),
  ]);
  const ctx: DraftContext = {
    templates: templates.map((t) => ({ id: t.id, name: t.name, channel: String(t.channel) })),
    stages: stages.map((s) => ({ key: String(s.stage), name: s.name })),
  };
  const prompt = buildJourneyPrompt(sentence, ctx);
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "JOURNEY_DRAFT",
      refId: `${user.organisationId}:journey`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: "",
      accept: (reply) => {
        const checked = parseJourneyDraft(reply, ctx);
        return checked.ok ? { ok: true, text: reply } : { ok: false, reason: checked.reason };
      },
    },
    { timeoutMs: DRAFT_TIMEOUT_MS, ...deps },
  );
  if (out.template) return { kind: "unavailable" };
  const checked = parseJourneyDraft(out.text, ctx);
  if (!checked.ok) return { kind: "unavailable" };
  if ("cannot" in checked) return { kind: "cannot", reason: checked.cannot };
  const names = new Map<string, string>(ctx.stages.map((s) => [s.key, s.name]));
  // Template names are unique per channel, so the channel is said beside the name.
  const templateName = new Map(
    templates.map((t) => [t.id, `${t.name} (${CHANNEL_LABEL[t.channel]})`]),
  );
  return {
    kind: "journey",
    journey: checked.journey,
    lines: describeJourney(
      {
        ...checked.journey,
        steps: checked.journey.steps.map((s) => ({
          ...s,
          templateName: s.templateId ? (templateName.get(s.templateId) ?? null) : null,
        })),
      },
      (key) => names.get(key) ?? key.charAt(0) + key.slice(1).toLowerCase(),
    ),
  };
}
