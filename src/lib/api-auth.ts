import "server-only";

import type { SessionUser } from "./auth";
import { bearerToken, hashApiKey } from "./api-key";
import { db } from "./db";
import { AppError } from "./errors";

/**
 * The owner of an API key, with their role and team, or null for an unknown or revoked key or
 * a deactivated owner. Records when the key was last used.
 */
export async function userFromApiKey(key: string): Promise<SessionUser | null> {
  const found = await db.apiKey.findUnique({
    where: { hash: hashApiKey(key) },
    select: {
      id: true,
      user: {
        select: { id: true, email: true, name: true, role: true, teamId: true, active: true },
      },
    },
  });
  if (!found || !found.user.active) return null;
  await db.apiKey.update({ where: { id: found.id }, data: { lastUsed: new Date() } });
  const { id, email, name, role, teamId } = found.user;
  return { id, email, name, role, teamId };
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
