// organisations module - writes. Sign-up has no signed-in user, so instead of a role check the
// action in actions.ts rate-limits it; everything else takes the session user explicitly.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import type { Plan } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { hashPassword } from "@/lib/password";
import { parseInput } from "@/lib/validation";

import { slugify, trialEndsAt, uniqueSlug } from "./service";
import { newOrganisationSchema, signupSchema } from "./types";

export type NewOrganisation = { id: string; name: string; slug: string; plan: Plan };

const ORG_FIELDS = { id: true, name: true, slug: true, plan: true } as const;

/** A slug nobody has: the company's name, numbered when another organisation got there first. */
async function freeSlug(company: string): Promise<string> {
  const base = slugify(company);
  const taken = await db.organisation.findMany({
    where: { slug: { startsWith: base } },
    select: { slug: true },
  });
  return uniqueSlug(base, new Set(taken.map((o) => o.slug)));
}

/**
 * Self-service sign-up: a new person, their company as a new organisation on a 14-day trial, and
 * that person as its first ADMIN. An email that already has an account is refused: that person
 * signs in and adds the organisation from there (`createOrganisation`), so nobody can attach an
 * organisation to someone else's account. Audited inside the new organisation.
 */
export async function signUp(
  raw: unknown,
  now: Date = new Date(),
): Promise<{ userId: string; organisation: NewOrganisation }> {
  const input = parseInput(signupSchema, raw);
  const existing = await db.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw new AppError("VALIDATION", "This email already has an account. Sign in instead.", {
      email: "This email already has an account. Sign in instead.",
    });
  }
  const password = await hashPassword(input.password);
  const slug = await freeSlug(input.company);
  let userId = "";
  const organisation = await withAudit<NewOrganisation>(
    {
      actor: null,
      organisationId: (o) => o.id,
      entity: "Organisation",
      entityId: (o) => o.id,
      action: "CREATE",
      after: (o: NewOrganisation) => o,
    },
    async () => {
      const { memberships, ...created } = await db.organisation.create({
        data: {
          name: input.company,
          slug,
          plan: input.plan,
          status: "TRIALING",
          trialEndsAt: trialEndsAt(now),
          memberships: {
            create: {
              role: "ADMIN",
              user: { create: { name: input.name, email: input.email, password } },
            },
          },
        },
        select: { ...ORG_FIELDS, memberships: { select: { userId: true } } },
      });
      userId = memberships[0]!.userId;
      await db.user.update({ where: { id: userId }, data: { lastOrganisationId: created.id } });
      return created;
    },
  );
  return { userId, organisation };
}

/**
 * A signed-in person sets up another organisation of their own (one email, several
 * organisations). They become its ADMIN; it starts its own trial. Audited in the new one.
 */
export async function createOrganisation(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<NewOrganisation> {
  const input = parseInput(newOrganisationSchema, raw);
  const slug = await freeSlug(input.company);
  return withAudit<NewOrganisation>(
    {
      actor: user,
      organisationId: (o) => o.id,
      entity: "Organisation",
      entityId: (o) => o.id,
      action: "CREATE",
      after: (o: NewOrganisation) => o,
    },
    () =>
      db.organisation.create({
        data: {
          name: input.company,
          slug,
          plan: input.plan,
          status: "TRIALING",
          trialEndsAt: trialEndsAt(now),
          memberships: { create: { role: "ADMIN", userId: user.id } },
        },
        select: ORG_FIELDS,
      }),
  );
}
