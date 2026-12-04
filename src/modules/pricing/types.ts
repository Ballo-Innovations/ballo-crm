// pricing module - the rule forms (E15-03). Kwacha as typed; stored in ngwee and basis points.

import { z } from "zod";

import type { RuleConfig } from "./service";

const kwacha = (field: string) =>
  z.coerce
    .number({ error: `Enter ${field} in kwacha, like 1500.` })
    .min(0, "A price cannot be negative.")
    .max(100_000_000, "That amount is too large.")
    .transform((v) => Math.round(v * 100));

const percent = z.coerce
  .number({ error: "Enter a percentage, like 5." })
  .gt(0, "Enter more than 0%.")
  .max(100, "Enter 100% or less.")
  .transform((v) => Math.round(v * 100));

const whole = (message: string, min: number, max: number) =>
  z.coerce.number({ error: message }).int(message).min(min, message).max(max, message);

const tierSchema = z.object({
  kind: z.literal("TIER"),
  tiers: z
    .array(
      z.object({
        minQty: whole("Enter a whole number of units, 1 or more.", 1, 100_000),
        unitPrice: kwacha("the unit price"),
      }),
    )
    .min(1, "Add at least one tier.")
    .max(10, "Use up to 10 tiers."),
});

const termSchema = z.object({
  kind: z.literal("TERM"),
  steps: z
    .array(
      z.object({
        minMonths: whole("Enter whole months, 1 to 120.", 1, 120),
        bps: percent,
      }),
    )
    .min(1, "Add at least one step.")
    .max(10, "Use up to 10 steps."),
});

const volumeSchema = z.object({
  kind: z.literal("VOLUME"),
  minTotal: kwacha("the amount"),
  bps: percent,
});

const bundleSchema = z.object({
  kind: z.literal("BUNDLE"),
  withCodes: z
    .array(z.string().trim().min(1).max(40))
    .min(1, "Pick the products it is bundled with."),
  bps: percent,
});

/** A rule as the settings form sends it; checked for overlaps and comes out as RuleConfig. */
export const ruleConfigSchema = z
  .discriminatedUnion("kind", [tierSchema, termSchema, volumeSchema, bundleSchema], {
    error: "Pick a rule kind.",
  })
  .superRefine((rule, ctx) => {
    if (rule.kind === "TIER") {
      const seen = new Set<number>();
      rule.tiers.forEach((t, i) => {
        if (seen.has(t.minQty)) {
          ctx.addIssue({
            code: "custom",
            path: ["tiers", i, "minQty"],
            message: "Two tiers start at the same quantity.",
          });
        }
        seen.add(t.minQty);
      });
      const sorted = [...rule.tiers].sort((a, b) => a.minQty - b.minQty);
      sorted.forEach((t, i) => {
        if (i > 0 && t.unitPrice > sorted[i - 1]!.unitPrice) {
          ctx.addIssue({
            code: "custom",
            path: ["tiers"],
            message: "A bigger tier cannot cost more a unit than a smaller one.",
          });
        }
      });
    }
    if (rule.kind === "TERM") {
      const seen = new Set<number>();
      rule.steps.forEach((s, i) => {
        if (seen.has(s.minMonths)) {
          ctx.addIssue({
            code: "custom",
            path: ["steps", i, "minMonths"],
            message: "Two steps start at the same term.",
          });
        }
        seen.add(s.minMonths);
      });
    }
  })
  .transform((rule): RuleConfig => {
    if (rule.kind === "TIER") {
      return { kind: "TIER", tiers: [...rule.tiers].sort((a, b) => a.minQty - b.minQty) };
    }
    if (rule.kind === "TERM") {
      return { kind: "TERM", steps: [...rule.steps].sort((a, b) => a.minMonths - b.minMonths) };
    }
    if (rule.kind === "BUNDLE") return { ...rule, withCodes: [...new Set(rule.withCodes)] };
    return rule;
  });

export const setupFeeSchema = z.object({ setupFee: kwacha("the setup fee") });

export type PriceRuleView = {
  id: string;
  productCode: string;
  config: RuleConfig;
  active: boolean;
};
