// automation module - types and the rule form (E14-05).

import { Grade, LeadChannel, LeadStatus } from "@prisma/client";
import { z } from "zod";

import { DEFAULT_CURRENCY, toMinorUnits } from "@/lib/money";
import { STAGE_KEY_PATTERN } from "@/modules/pipeline/types";

import {
  LEAD_TRIGGERS,
  TRIGGER_KEYS,
  TRIGGERS_WITH_DAYS,
  type Action,
  type Conditions,
  type TriggerKey,
} from "./service";
import { sectorKeySchema } from "@/modules/sectors/types";

export const MAX_ACTIONS_PER_RULE = 5;

const many = <T extends Record<string, string>>(values: T, message: string) =>
  z
    .array(z.enum(values, { error: message }))
    .max(20)
    .optional();

const conditionsSchema = z
  .object({
    grades: many(Grade, "Pick grades from the list."),
    stages: z
      .array(z.string().regex(STAGE_KEY_PATTERN, "Pick stages from the list."))
      .max(20)
      .optional(),
    sectors: z.array(sectorKeySchema).max(20).optional(),
    channels: many(LeadChannel, "Pick channels from the list."),
    leadStatuses: many(LeadStatus, "Pick statuses from the list."),
    ownerIds: z.array(z.string().min(1).max(40)).max(50).optional(),
    /** In the main unit of the organisation's currency, as typed; stored as minor units. */
    minAmount: z.preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z.coerce
        .number({ error: "Enter an amount, like 50000." })
        .min(0, "Enter an amount of 0 or more.")
        .max(1_000_000_000, "That amount is too large.")
        .optional(),
    ),
  })
  .default({});

const actionSchema = z.discriminatedUnion(
  "type",
  [
    z.object({
      type: z.literal("CREATE_TASK"),
      title: z
        .string({ error: "Say what the task is." })
        .trim()
        .min(1, "Say what the task is.")
        .max(140, "Keep the task under 140 characters."),
      dueInDays: z.coerce
        .number({ error: "Enter the days until it is due." })
        .int("Enter whole days.")
        .min(0, "Enter 0 days or more.")
        .max(365, "Enter a year or less."),
    }),
    z.object({
      type: z.literal("NOTIFY"),
      who: z.enum(["OWNER", "MANAGER"], { error: "Pick who is told." }),
      message: z
        .string({ error: "Write the message." })
        .trim()
        .min(1, "Write the message.")
        .max(200, "Keep the message under 200 characters."),
    }),
    z.object({
      type: z.literal("ASSIGN_OWNER"),
      userId: z.string({ error: "Pick the new owner." }).min(1, "Pick the new owner.").max(40),
    }),
    z.object({
      type: z.literal("SET_LEAD_STATUS"),
      status: z.enum(
        [LeadStatus.NEW, LeadStatus.CONTACTED, LeadStatus.QUALIFIED, LeadStatus.DISQUALIFIED],
        {
          error: "Pick New, Contacted, Qualified or Disqualified.",
        },
      ),
    }),
    z.object({
      type: z.literal("SEND_TEMPLATE"),
      templateId: z.string({ error: "Pick a template." }).min(1, "Pick a template.").max(40),
    }),
  ],
  { error: "Pick what to do." },
);

/**
 * Add or edit a rule. Comes out with amounts in minor units of the organisation's currency
 * (E12-16) and only the conditions that are set.
 */
export const ruleInputSchemaFor = (
  currency: string = DEFAULT_CURRENCY,
  /** E21-02: deal values are counts, so the amount is kept as typed. */
  counts = false,
) =>
  z
    .object({
      name: z
        .string({ error: "Give the rule a name." })
        .trim()
        .min(1, "Give the rule a name.")
        .max(80, "Keep the name under 80 characters."),
      trigger: z.enum(TRIGGER_KEYS, { error: "Pick when the rule runs." }),
      days: z.preprocess(
        (v) => (v === "" || v === null ? undefined : v),
        z.coerce
          .number({ error: "Enter a number of days." })
          .int("Enter whole days.")
          .min(1, "Enter 1 day or more.")
          .max(365, "Enter a year or less.")
          .optional(),
      ),
      conditions: conditionsSchema,
      actions: z
        .array(actionSchema)
        .min(1, "Add at least one action.")
        .max(MAX_ACTIONS_PER_RULE, `A rule can have up to ${MAX_ACTIONS_PER_RULE} actions.`),
    })
    .superRefine((r, ctx) => {
      if (TRIGGERS_WITH_DAYS.includes(r.trigger) && r.days === undefined) {
        ctx.addIssue({ code: "custom", path: ["days"], message: "Enter a number of days." });
      }
      r.actions.forEach((a, i) => {
        if (
          (a.type === "SET_LEAD_STATUS" || a.type === "SEND_TEMPLATE") &&
          !LEAD_TRIGGERS.includes(r.trigger)
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["actions", i, "type"],
            message: "This action needs a lead: pick a lead trigger or another action.",
          });
        }
      });
    })
    .transform((r) => {
      const c = r.conditions;
      const conditions: Conditions = {};
      if (TRIGGERS_WITH_DAYS.includes(r.trigger)) conditions.days = r.days;
      for (const key of [
        "grades",
        "stages",
        "sectors",
        "channels",
        "leadStatuses",
        "ownerIds",
      ] as const) {
        const list = c[key];
        if (list && list.length) (conditions as Record<string, unknown>)[key] = [...new Set(list)];
      }
      if (typeof c.minAmount === "number")
        conditions.minAmount = counts
          ? Math.round(c.minAmount)
          : toMinorUnits(c.minAmount, currency);
      return { name: r.name, trigger: r.trigger, conditions, actions: r.actions as Action[] };
    });

export const ruleInputSchema = ruleInputSchemaFor();

export type RuleInput = z.input<typeof ruleInputSchema>;

export const ruleIdSchema = z.string().min(1).max(40);

/** A ready-made rule, named by its key ("journey-quiet-for-21-days-tell-the-owner"). */
export const presetKeySchema = z
  .string({ error: "Pick a ready-made rule." })
  .trim()
  .min(1, "Pick a ready-made rule.")
  .max(120, "Pick a ready-made rule.");

export type RunView = {
  id: string;
  at: string;
  entity: string;
  entityId: string;
  label: string;
  href: string | null;
  status: "OK" | "FAILED" | "SKIPPED";
  error: string | null;
};

export type RuleView = {
  id: string;
  name: string;
  trigger: TriggerKey;
  conditions: Conditions;
  actions: Action[];
  enabled: boolean;
  updatedAt: string;
  lastRunAt: string | null;
};

export type RuleOptions = {
  owners: { id: string; name: string }[];
  templates: { id: string; name: string }[];
};

/** E21-07: what should happen, in the admin's own words. */
export const ruleSentenceSchema = z.object({
  sentence: z
    .string({ error: "Say what should happen." })
    .trim()
    .min(10, "Say a little more: when it happens and what to do.")
    .max(400, "Keep it under 400 characters."),
});
