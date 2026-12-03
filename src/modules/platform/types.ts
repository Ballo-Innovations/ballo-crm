// platform module - the platform admin console (E12-14).
//
// Types and zod schemas for this module. Enums come from Prisma.

import { Plan, type OrganisationStatus } from "@prisma/client";
import { z } from "zod";

import type { OrganisationAccess } from "@/lib/organisation-access";

import { TRIAL_EXTENSION_MAX_DAYS, type ConsoleAction } from "./service";

const DAYS_MESSAGE = `Enter a whole number of days, from 1 to ${TRIAL_EXTENSION_MAX_DAYS}.`;

/** One console command, as the screen and the API send it. */
export const consoleCommandSchema = z.discriminatedUnion(
  "action",
  [
    z.object({ action: z.literal("suspend") }),
    z.object({ action: z.literal("reactivate") }),
    z.object({ action: z.literal("activate") }),
    z.object({ action: z.literal("endTrial") }),
    z.object({
      action: z.literal("extendTrial"),
      days: z.coerce
        .number({ error: DAYS_MESSAGE })
        .int(DAYS_MESSAGE)
        .min(1, DAYS_MESSAGE)
        .max(TRIAL_EXTENSION_MAX_DAYS, DAYS_MESSAGE),
    }),
    z.object({
      action: z.literal("changePlan"),
      plan: z.enum(Plan, { error: "Choose a plan." }),
    }),
  ],
  { error: "That is not something the console can do." },
);

export const organisationIdSchema = z
  .string({ error: "That organisation isn't available." })
  .trim()
  .regex(/^[\w-]{1,40}$/, "That organisation isn't available.");

/** One organisation as the console lists it. Nothing here comes from inside the organisation. */
export type PlatformOrganisation = {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  status: OrganisationStatus;
  trialEndsAt: Date | null;
  /** The end of the last paid month (E12-10); null when nothing has been paid. */
  paidUntil: Date | null;
  /** Members who can sign in: what counts against the plan's seats. */
  activeMembers: number;
  createdAt: Date;
  /** What it may do right now (`src/lib/organisation-access.ts`). */
  access: OrganisationAccess;
  /** The commands that apply to it now. */
  actions: ConsoleAction[];
};
