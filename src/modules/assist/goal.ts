// assist module - "Start from the goal" on New message (design system, "AI input modes on
// forms"). Brutus picks the suggested campaign the goal describes, if any; the rules pick the
// channel and filters. Nothing is sent: the composer moves on to its Recipients step.

import "server-only";

import { z } from "zod";

import { classifyText } from "@/lib/llm";
import { assertCan, type RbacUser } from "@/lib/rbac";
import { CAMPAIGN_KEYS } from "@/modules/campaigns/service";

import { planFromGoal, type GoalPlan } from "./service";

export const goalSchema = z.string().trim().min(5, "Say what the message should achieve.").max(500);

const NONE = "none of these";

export async function planGoal(
  user: RbacUser,
  raw: unknown,
): Promise<GoalPlan & { source: "brutus" | "rules" }> {
  assertCan(user, "engagement.log");
  const goal = goalSchema.parse(raw);
  const rules = planFromGoal(goal);
  const picked = await classifyText(user.organisationId, {
    kind: "assist-message-goal",
    labels: [...CAMPAIGN_KEYS, NONE],
    text: goal,
    refId: `goal:${goal.slice(0, 40)}`,
  });
  if (!picked) return { ...rules, source: "rules" };
  return { ...rules, playKey: picked.label === NONE ? null : picked.label, source: "brutus" };
}
