import "server-only";

import type { Role } from "@prisma/client";

import { cache } from "react";

import { auth } from "@/auth";

import { sessionUserFromToken, type SessionUser } from "./auth-session";
import { organisationAccessFor } from "./organisation";
import { assertCan, assertRole, type Capability } from "./rbac";
import { withReportingLine } from "./reporting-line";

export type { SessionUser };

/**
 * Who the session cookie says is signed in, and into which organisation, without asking
 * whether that organisation can still be opened. Only for the places that must work whatever
 * its state: the notice a suspended organisation's member sees, and the platform console, which
 * is outside any organisation. Everything else uses `getSessionUser`.
 */
export async function getSessionIdentity(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user) return null;
  const { id, organisationId, role, teamId, email, name } = session.user as Record<string, unknown>;
  return sessionUserFromToken({ uid: id, org: organisationId, role, teamId, email, name });
}

/** One lookup per request, however many times the session user is asked for. */
const canBeOpened = cache(
  async (organisationId: string) => (await organisationAccessFor(organisationId)) !== "SUSPENDED",
);

/**
 * Current signed-in user from the Auth.js session (organisation, role and team included), or
 * null. Null as well when the session's organisation has been suspended since sign-in or no
 * longer exists (E12-14): the token lives for hours, so the status is read here, and a session
 * of a suspended organisation is treated as signed out by every page, action and API route.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const user = await getSessionIdentity();
  if (!user) return null;
  if (!(await canBeOpened(user.organisationId))) return null;
  // Team and reporting line as they are now, not as they were at sign-in (E18-02).
  return withReportingLine(user);
}

/**
 * Guard for the top of every server action / API route, by capability:
 * `requireCan("records.edit")` -> zod parse -> `withAudit(...)`.
 * The matrix lives in src/lib/rbac.ts (docs/02-architecture/05-security-rbac-audit.md).
 * For "own"/"team" scopes, also check the record: `canEditRecord`, `accountReadFilter`.
 */
export async function requireCan(capability: Capability): Promise<SessionUser> {
  return assertCan(await getSessionUser(), capability);
}

/** Same guard by explicit role list, for the rare case no capability fits. */
export async function requireRole(roles: readonly Role[]): Promise<SessionUser> {
  return assertRole(await getSessionUser(), roles);
}
