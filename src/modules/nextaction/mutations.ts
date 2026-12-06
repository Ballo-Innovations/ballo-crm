// nextaction module - writes (E21-06): accept a next best action (files its task) or dismiss
// it for this person, remembered so the record shows its next one instead.

import "server-only";

import { z } from "zod";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { formatFor } from "@/lib/format";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createTask } from "@/modules/tasks/mutations";

import { getNextAction } from "./queries";
import { dismissalKey, RULE_KEYS } from "./service";

const DAY = 24 * 60 * 60 * 1000;
/** A dismissed action stays away this long; if the reason is still there after, it returns. */
export const DISMISS_DAYS = 30;

const subjectSchema = z.object({
  type: z.enum(["lead", "opportunity", "account"], { error: "That record isn't available." }),
  id: z.string().min(1).max(40),
});
const ruleSchema = subjectSchema.extend({
  rule: z.enum(RULE_KEYS, { error: "That suggestion isn't available." }),
});

/** Puts this suggestion aside for this person on this record. */
export async function dismissNextAction(user: SessionUser, raw: unknown, now: Date = new Date()) {
  const input = parseInput(ruleSchema, raw);
  const current = await getNextAction(user, input.type, input.id, now);
  if (!current || current.rule !== input.rule) {
    throw new AppError(
      "NOT_FOUND",
      "That suggestion has already changed. Reload to see the new one.",
    );
  }
  const db = tenantDb(user.organisationId);
  const key = {
    userId: user.id,
    kind: "NEXT_ACTION" as const,
    itemKey: dismissalKey(input.type, input.id, input.rule),
  };
  const until = new Date(now.getTime() + DISMISS_DAYS * DAY);
  return withAudit(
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
}

/** Accepts a suggestion that files a task: the task, due tomorrow, on the record. */
export async function acceptNextAction(user: SessionUser, raw: unknown, now: Date = new Date()) {
  const input = parseInput(ruleSchema, raw);
  const current = await getNextAction(user, input.type, input.id, now);
  if (!current || current.rule !== input.rule || current.accept.kind !== "task") {
    throw new AppError(
      "NOT_FOUND",
      "That suggestion has already changed. Reload to see the new one.",
    );
  }
  const fmt = formatFor(await getOrganisationLocale(user.organisationId));
  return createTask(
    user,
    { type: input.type, id: input.id },
    { title: current.accept.title, dueDate: fmt.isoDate(new Date(now.getTime() + DAY)) },
  );
}
