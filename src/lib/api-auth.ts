import "server-only";

import type { SessionUser } from "./auth";
import { bearerToken, hashApiKey } from "./api-key";
import { db } from "./db";
import { AppError } from "./errors";
import { planAllows } from "./plans";
import { withReportingLine } from "./reporting-line";

/**
 * The owner of an API key in the key's organisation, with their role and team there, or null
 * for an unknown or revoked key, a deactivated owner or a suspended organisation. Records when
 * the key was last used.
 *
 * This is one of the few lookups on `db` rather than `tenantDb`: the key is what tells us the
 * organisation. Its hash is unique across the platform.
 */
export async function userFromApiKey(key: string): Promise<SessionUser | null> {
  const found = await db.apiKey.findUnique({
    where: { hash: hashApiKey(key) },
    select: {
      id: true,
      organisationId: true,
      organisation: { select: { status: true, plan: true } },
      user: { select: { id: true, email: true, name: true } },
    },
  });
  if (!found || found.organisation.status === "SUSPENDED") return null;
  // API access is part of the Growth plan and up; a key made before a move down stops working.
  if (!planAllows(found.organisation.plan, "api")) return null;
  const membership = await db.membership.findUnique({
    where: {
      userId_organisationId: { userId: found.user.id, organisationId: found.organisationId },
    },
    select: { role: true, teamId: true, active: true },
  });
  if (!membership?.active) return null;
  await db.apiKey.update({ where: { id: found.id }, data: { lastUsed: new Date() } });
  const { id, email, name } = found.user;
  // A key acts with its owner's reporting line, like their session would (E18-02).
  return withReportingLine({
    id,
    email,
    name,
    organisationId: found.organisationId,
    role: membership.role,
    teamId: membership.teamId,
  });
}

/**
 * Who is calling an `/api/v1` route: `Authorization: Bearer <key>` (integrations) or the session
 * cookie (the app). A bad key is 401, never a fall back to the session.
 */
export async function requireApiUser(req: Request): Promise<SessionUser> {
  const key = bearerToken(req.headers.get("authorization"));
  // The session code is loaded only without a key, so key checks stay testable on their own.
  const user = key ? await userFromApiKey(key) : await (await import("./auth")).getSessionUser();
  if (!user) {
    throw new AppError(
      "UNAUTHENTICATED",
      key ? "That API key is not valid." : "Sign in to continue.",
    );
  }
  return user;
}
