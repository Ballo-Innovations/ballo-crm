// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Types and zod schemas for this module. Enums come from Prisma.

import type { OrganisationStatus, Role } from "@prisma/client";
import { Plan } from "@prisma/client";
import { z } from "zod";

const text = (min: string, max: number) =>
  z.string({ error: min }).trim().min(1, min).max(max, `Keep it under ${max} characters.`);

/** Self-service sign-up: a person and the company they are setting BalloCRM up for. */
export const signupSchema = z.object({
  name: text("Enter your name.", 120),
  email: z
    .string({ error: "Enter a valid email, like name@company.zm." })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Enter a valid email, like name@company.zm." })),
  password: z
    .string({ error: "Use at least 10 characters." })
    .min(10, "Use at least 10 characters.")
    .max(200, "Keep it under 200 characters."),
  company: text("Enter your company's name.", 80),
  // Enterprise is arranged with sales, never picked on the form.
  plan: z.enum([Plan.STARTER, Plan.GROWTH]).default(Plan.STARTER),
});

export type SignupInput = z.output<typeof signupSchema>;

/** A signed-in person adding another organisation of their own. */
export const newOrganisationSchema = signupSchema.pick({ company: true, plan: true });

/** One organisation the signed-in person can open, for the switcher. */
export type OrganisationOption = {
  id: string;
  name: string;
  role: Role;
  current: boolean;
};

/** The organisation the session is in, as the shell shows it. */
export type CurrentOrganisation = {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  status: OrganisationStatus;
  /** Days of trial left; null when it is not on a trial. */
  trialDaysLeft: number | null;
  onboarded: boolean;
};
