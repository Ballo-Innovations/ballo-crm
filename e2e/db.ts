import { PrismaClient } from "@prisma/client";

/**
 * The database as the end-to-end specs use it. The seeded demo organisation (prisma/seed.ts) is
 * the one the specs sign in to, so rows they create must land in it: this client sets the
 * session setting every business table's `organisationId` defaults to (ADR-005), exactly as the
 * seed does. Reads are not filtered, so specs find their own rows by the prefix they gave them.
 */
export const DEMO_ORG_ID = "org_demo";

function demoUrl(): string {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.searchParams.set("options", `-c app.organisation_id=${DEMO_ORG_ID}`);
  return url.toString();
}

export const db = new PrismaClient({ datasourceUrl: demoUrl() });

/** Filter for "a user who has this role in the demo organisation". */
export const withRole = (
  role: "ADMIN" | "MANAGER" | "REP" | "MARKETING" | "LEGAL" | "READONLY",
) => ({
  memberships: { some: { organisationId: DEMO_ORG_ID, role } },
});

/** A user's membership of the demo organisation: where role, team and active now live. */
export const demoMembership = (email: string) =>
  db.membership.findFirstOrThrow({ where: { organisationId: DEMO_ORG_ID, user: { email } } });
