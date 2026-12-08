import { z } from "zod";

/**
 * Credentials check and the organisation and role claims (E0-04, ADR-005). Pure: the database lookup and the password
 * check are passed in, so this is unit-tested without Prisma. Wired up in `src/auth.ts`.
 */

// Mirrors the Prisma `Role` enum. Kept as a literal list so this file stays edge-safe;
// `src/lib/auth-session.test.ts` and the type below fail if the two drift.
export const ROLES = ["ADMIN", "MANAGER", "REP", "MARKETING", "LEGAL", "READONLY"] as const;
export type Role = (typeof ROLES)[number];

/**
 * Who is signed in, and into which organisation (ADR-005). `role` and `teamId` are the user's
 * in that organisation; the same person may hold another role in another one.
 * `teamId` drives the rep "team only" row filter (src/lib/rbac.ts); null = no team.
 */
export type SessionUser = {
  id: string;
  email: string;
  name: string;
  organisationId: string;
  role: Role;
  teamId: string | null;
  /** A manager's reporting line (E18-02), filled per request; see `RbacUser` in rbac.ts. */
  reportIds?: readonly string[] | null;
  /** A page's team filter (E18-02); never set by sign-in. See `RbacUser`. */
  teamFilter?: readonly string[] | null;
};

/** A user's place in one organisation, as sign-in and switching need it. */
export type MembershipClaim = {
  organisationId: string;
  role: Role;
  teamId: string | null;
  /** Deactivated members (E8-01) cannot open the organisation. */
  active?: boolean;
  /** A suspended organisation cannot be opened by anyone. */
  suspended?: boolean;
};

/**
 * The membership a session opens: the preferred organisation (the one used last, or the one
 * being switched to) when the user can still open it, otherwise their first usable one.
 */
export function pickMembership(
  memberships: readonly MembershipClaim[],
  preferredOrganisationId?: string | null,
): MembershipClaim | null {
  const usable = memberships.filter((m) => m.active !== false && !m.suspended);
  return usable.find((m) => m.organisationId === preferredOrganisationId) ?? usable[0] ?? null;
}

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1),
});

type StoredUser = {
  id: string;
  email: string;
  name: string;
  password: string;
  lastOrganisationId?: string | null;
  memberships: readonly MembershipClaim[];
};

export type AuthorizeDeps = {
  findUserByEmail: (email: string) => Promise<StoredUser | null>;
  verifyPassword: (plain: string, hash: string) => Promise<boolean>;
};

/** The signed-in user for valid credentials, otherwise null. Never says which part was wrong. */
export async function authorizeCredentials(
  input: unknown,
  deps: AuthorizeDeps,
): Promise<SessionUser | null> {
  const parsed = credentialsSchema.safeParse(input);
  if (!parsed.success) return null;

  const user = await deps.findUserByEmail(parsed.data.email);
  if (!user) return null;
  // Someone with no organisation they can open (all deactivated or suspended) cannot sign in.
  const membership = pickMembership(user.memberships, user.lastOrganisationId);
  if (!membership) return null;
  if (!(await deps.verifyPassword(parsed.data.password, user.password))) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    organisationId: membership.organisationId,
    role: membership.role,
    teamId: membership.teamId,
  };
}

type Claims = Record<string, unknown>;

type ClaimSource = {
  id?: string;
  organisationId?: string;
  role?: Role;
  teamId?: string | null;
};

/**
 * Auth.js `jwt` callback: copy id, organisation, role and team onto the token at sign-in
 * (`user` is set only then).
 */
export function withUserClaims<T extends Claims>(token: T, user: ClaimSource | undefined): T {
  if (!user) return token;
  return {
    ...token,
    uid: user.id,
    org: user.organisationId,
    role: user.role,
    teamId: user.teamId ?? null,
  };
}

/** The token after switching organisation: same person, the other membership's claims. */
export function withMembershipClaims<T extends Claims>(token: T, membership: MembershipClaim): T {
  return {
    ...token,
    org: membership.organisationId,
    role: membership.role,
    teamId: membership.teamId,
  };
}

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** The session user from a token, or null when it lacks a valid id, organisation and role. */
export function sessionUserFromToken(token: Claims | null | undefined): SessionUser | null {
  if (!token || typeof token.uid !== "string" || !isRole(token.role)) return null;
  // A token from before multi-tenancy has no organisation: treated as signed out.
  if (typeof token.org !== "string" || !token.org) return null;
  return {
    id: token.uid,
    organisationId: token.org,
    email: typeof token.email === "string" ? token.email : "",
    name: typeof token.name === "string" ? token.name : "",
    role: token.role,
    teamId: typeof token.teamId === "string" ? token.teamId : null,
  };
}
