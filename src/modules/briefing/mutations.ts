// briefing module - writes (E21-05): snooze an item, a one-tap follow-up task, Brutus's wording
// of the briefing, and the nightly run that prepares each member's briefing.

import "server-only";

import { z } from "zod";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { formatFor } from "@/lib/format";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { getOrganisationLocale } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { getIndustryView } from "@/modules/industry/queries";
import { createTask } from "@/modules/tasks/mutations";

import { getBriefing, type Briefing } from "./queries";
import { acceptBriefing, briefingFacts, briefingPrompt, templateSummary } from "./service";

const DAY = 24 * 60 * 60 * 1000;

const snoozeSchema = z.object({
  itemKey: z.string().regex(/^(lead|contact):[\w-]{1,40}$/, "That item isn't available."),
  for: z.enum(["day", "week"], { error: "Pick how long." }),
});

/** Puts a briefing item aside for a day or a week; it comes back after. This person's only. */
export async function snoozeBriefingItem(user: SessionUser, raw: unknown, now: Date = new Date()) {
  const input = parseInput(snoozeSchema, raw);
  const until = new Date(now.getTime() + (input.for === "day" ? DAY : 7 * DAY));
  const db = tenantDb(user.organisationId);
  const key = { userId: user.id, kind: "BRIEFING" as const, itemKey: input.itemKey };
  await withAudit(
    { actor: user, entity: "Dismissal", entityId: (d) => d.id, action: "UPDATE" },
    () =>
      db.dismissal.upsert({
        where: {
          organisationId_userId_kind_itemKey: { organisationId: user.organisationId, ...key },
        },
        create: { ...key, until },
        update: { until },
        select: { id: true },
      }),
  );
  return { until };
}

const followUpSchema = z.object({
  type: z.enum(["lead", "account"]),
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(120),
});

/** One tap: a "Follow up with <name>" task due tomorrow on the lead or the person's record. */
export async function followUpTask(user: SessionUser, raw: unknown, now: Date = new Date()) {
  const input = parseInput(followUpSchema, raw);
  const fmt = formatFor(await getOrganisationLocale(user.organisationId));
  return createTask(
    user,
    { type: input.type, id: input.id },
    { title: `Follow up with ${input.name}`, dueDate: fmt.isoDate(new Date(now.getTime() + DAY)) },
  );
}

export type WordedBriefing = Briefing & { summary: string; source: "ai" | "template" };

/**
 * The briefing worded by Brutus, every name and number checked against the rule output; the
 * template when Brutus is off for the plan, down, or adds anything. Cached per prompt, so the
 * nightly run's wording is what the morning shows.
 */
export async function wordedBriefing(
  user: SessionUser,
  now: Date = new Date(),
  deps: Partial<NarrativeDeps> = {},
): Promise<WordedBriefing> {
  const briefing = await getBriefing(user, now);
  const facts = briefingFacts(briefing.items, briefing.changes);
  const fallback = templateSummary(facts);
  if (!briefing.items.length && !briefing.changes.length) {
    return { ...briefing, summary: fallback, source: "template" };
  }
  const view = await getIndustryView(user.organisationId);
  const prompt = briefingPrompt(facts, view.vocabulary.kind || "business");
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "BRIEFING",
      refId: `${user.id}:briefing`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback,
      accept: (reply) => acceptBriefing(reply, facts),
    },
    deps,
  );
  return { ...briefing, summary: out.text, source: out.template ? "template" : "ai" };
}

/**
 * The nightly run (E21-05): prepares each active member's briefing in the organisation's own
 * night, so the wording is ready in the morning. Never throws for one member.
 */
export async function prepareBriefings(
  organisationId: string,
  now: Date = new Date(),
  deps: Partial<NarrativeDeps> = {},
): Promise<number> {
  const db = tenantDb(organisationId);
  const members = await db.membership.findMany({
    where: { active: true },
    select: { role: true, teamId: true, user: { select: { id: true, name: true, email: true } } },
  });
  let prepared = 0;
  for (const m of members) {
    const user: SessionUser = { ...m.user, organisationId, role: m.role, teamId: m.teamId };
    if (!can(user, "engagement.log")) continue;
    await wordedBriefing(user, now, deps)
      .then(() => prepared++)
      .catch((err: unknown) => {
        process.stderr.write(`[jobs] briefing failed for ${user.id}: ${String(err)}\n`);
      });
  }
  return prepared;
}
