import type { HandoverStatus, Lifecycle } from "@prisma/client";

import type { TemplateStep } from "./types";

const DAY = 86_400_000;

/** The checklist a handover starts from when the organisation has not saved one. */
export const DEFAULT_HANDOVER_STEPS: readonly TemplateStep[] = [
  { label: "Kick-off call with the customer", dueDays: 3 },
  { label: "Confirm site details and access", dueDays: 7 },
  { label: "Install and configure", dueDays: 21 },
  { label: "Acceptance test with the customer", dueDays: 28 },
  { label: "Go live and hand to account management", dueDays: 30 },
];

type StoredTemplate = { productCode: string | null; steps: unknown };

/** A stored template's steps, or none when they do not read as steps. */
export function readSteps(raw: unknown): TemplateStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s: unknown) => {
    if (!s || typeof s !== "object") return [];
    const { label, dueDays } = s as { label?: unknown; dueDays?: unknown };
    if (typeof label !== "string" || !label.trim()) return [];
    const days =
      typeof dueDays === "number" && Number.isInteger(dueDays) && dueDays >= 0 ? dueDays : 0;
    return [{ label: label.trim(), dueDays: days }];
  });
}

/**
 * The steps for a won deal: each of its products' own templates in turn, a step named twice
 * kept once (the earlier due date wins); with no product template, the organisation's default;
 * with no default saved, the built-in one.
 */
export function stepsForDeal(
  templates: readonly StoredTemplate[],
  productCodes: readonly string[],
): TemplateStep[] {
  const byProduct = productCodes.flatMap((code) =>
    readSteps(templates.find((t) => t.productCode === code)?.steps),
  );
  const source = byProduct.length
    ? byProduct
    : (() => {
        const saved = templates.find((t) => t.productCode === null);
        return saved ? readSteps(saved.steps) : [...DEFAULT_HANDOVER_STEPS];
      })();
  const kept = new Map<string, TemplateStep>();
  for (const s of source) {
    const key = s.label.toLowerCase();
    const had = kept.get(key);
    if (!had || s.dueDays < had.dueDays) kept.set(key, had ? { ...had, dueDays: s.dueDays } : s);
  }
  return [...kept.values()].sort((a, b) => a.dueDays - b.dueDays);
}

/** The handover's steps: due a number of days after the win, owned by the delivery owner. */
export function planItems(steps: readonly TemplateStep[], wonAt: Date, ownerId: string | null) {
  return steps.map((s, position) => ({
    position,
    label: s.label,
    dueAt: new Date(wonAt.getTime() + s.dueDays * DAY),
    ownerId,
  }));
}

/**
 * The lifecycle rules a handover follows: a win moves a prospect (or a customer who had
 * churned) to Onboarding; an Active or At-risk customer buying more stays where it is. Going
 * live moves Onboarding to Active. Null means no change.
 */
export function lifecycleOnWin(current: Lifecycle): Lifecycle | null {
  return current === "PROSPECT" || current === "CHURNED" ? "ONBOARDING" : null;
}

export function lifecycleOnLive(current: Lifecycle): Lifecycle | null {
  return current === "ONBOARDING" ? "ACTIVE" : null;
}

/** Not started, in progress, or live once every step is done. */
export function statusOf(items: readonly { done: boolean }[]): HandoverStatus {
  const done = items.filter((i) => i.done).length;
  if (items.length > 0 && done === items.length) return "DONE";
  return done === 0 ? "OPEN" : "IN_PROGRESS";
}

/** A step is overdue when it is not done and its due time has passed. */
export function isOverdue(item: { done: boolean; dueAt: Date | null }, now: Date): boolean {
  return !item.done && item.dueAt !== null && item.dueAt.getTime() < now.getTime();
}

export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY));
}

/** Median whole days from won to live over handovers that went live; null with none. */
export function medianDaysToLive(
  handovers: readonly { wonAt: Date; liveAt: Date | null }[],
): number | null {
  const days = handovers
    .flatMap((h) => (h.liveAt ? [(h.liveAt.getTime() - h.wonAt.getTime()) / DAY] : []))
    .sort((a, b) => a - b);
  if (!days.length) return null;
  const mid = Math.floor(days.length / 2);
  const m = days.length % 2 ? days[mid]! : (days[mid - 1]! + days[mid]!) / 2;
  return Math.round(m * 10) / 10;
}

/** Parses the Settings text area: one step a line, "label | days". */
export function parseStepLines(text: string): { label: string; dueDays: string }[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const at = l.lastIndexOf("|");
      return at < 0
        ? { label: l, dueDays: "0" }
        : { label: l.slice(0, at).trim(), dueDays: l.slice(at + 1).trim() || "0" };
    });
}

export function stepLines(steps: readonly TemplateStep[]): string {
  return steps.map((s) => `${s.label} | ${s.dueDays}`).join("\n");
}
