import type { Prisma } from "@prisma/client";

import type { Role } from "./auth-session";
import { AppError } from "./errors";
import { primaryNav, type NavItem } from "./site";

/**
 * Role-based access (E0-05): the permission matrix in
 * docs/02-architecture/05-security-rbac-audit.md as one table, plus the row filters that apply
 * it to queries. Pure and client-safe, so the nav can use it too. Server actions go through
 * `requireCan` / `requireRole` in `src/lib/auth.ts`; queries add `accountReadFilter`.
 */

/** all = everything; team = records owned by the user's team; own = records they own. */
export type Scope = "all" | "team" | "own" | "none";

export const CAPABILITIES = [
  "records.view", // view accounts and opportunities
  "records.edit", // edit accounts and opportunities
  "engagement.log",
  "abm.manage", // ABM plans and playbooks
  "contracts.send", // create and send contracts
  "dashboards.executive",
  "admin.manage", // audit log, users, API keys
  "data.exportErase",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const MATRIX: Record<Capability, Partial<Record<Role, Scope>>> = {
  "records.view": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "team",
    MARKETING: "all",
    LEGAL: "all",
    READONLY: "all",
  },
  "records.edit": { ADMIN: "all", MANAGER: "all", REP: "own" },
  "engagement.log": { ADMIN: "all", MANAGER: "all", REP: "all", MARKETING: "all" },
  "abm.manage": { ADMIN: "all", MANAGER: "all", MARKETING: "all" },
  "contracts.send": { ADMIN: "all", MANAGER: "all", LEGAL: "all" },
  "dashboards.executive": { ADMIN: "all", MANAGER: "all", MARKETING: "all", READONLY: "all" },
  "admin.manage": { ADMIN: "all" },
  "data.exportErase": { ADMIN: "all" },
};

export function scopeFor(role: Role, capability: Capability): Scope {
  return MATRIX[capability][role] ?? "none";
}

export function can(user: { role: Role }, capability: Capability): boolean {
  return scopeFor(user.role, capability) !== "none";
}

export type RbacUser = {
  id: string;
  organisationId: string;
  role: Role;
  teamId: string | null;
  /**
   * Reporting line (E18-02): for a MANAGER who manages one or more teams, the people whose
   * records they may see and edit (themselves, their teams' members and the members of every
   * team nested below). Null or absent = not bounded. Worked out per request in `getSessionUser`.
   */
  reportIds?: readonly string[] | null;
  /**
   * A team filter the user chose on a list, dashboard or the forecast (E18-02): the people of
   * that team and the teams below it. It narrows what the row filters return, never widens it.
   */
  teamFilter?: readonly string[] | null;
};

/** `where` AND the chosen team's owners, when a team filter is on. */
export function narrowed<W extends object>(user: RbacUser, where: W): W | { AND: [W, W] } {
  if (!user.teamFilter) return where;
  return { AND: [where, { ownerId: { in: [...user.teamFilter] } } as unknown as W] };
}

/** The reporting line that bounds this user's "all" scope, or null when unbounded. */
export function reportingLine(
  user: Pick<RbacUser, "role" | "reportIds">,
): readonly string[] | null {
  return user.role === "MANAGER" && user.reportIds ? user.reportIds : null;
}

/**
 * Whether the user may give a record to `ownerId`: anyone with edit scope "all", except that a
 * manager bounded by their reporting line hands records only to people in it (E18-02).
 * `null` (the lead pool) is always allowed to those who may assign.
 */
export function mayAssignTo(
  user: Pick<RbacUser, "role" | "reportIds">,
  ownerId: string | null,
): boolean {
  if (scopeFor(user.role, "records.edit") !== "all") return false;
  const line = reportingLine(user);
  return !line || ownerId === null || line.includes(ownerId);
}

/**
 * Where-clause for reading accounts (and, through `account`, their opportunities).
 * A rep sees accounts owned by anyone in their team, or only their own without a team.
 * This is the role filter inside one organisation; the organisation boundary itself is
 * enforced by `tenantDb` (src/lib/tenant-db.ts), which every query goes through.
 */
export function accountReadFilter(user: RbacUser): Prisma.AccountWhereInput {
  return narrowed(user, accountScope(user));
}

function accountScope(user: RbacUser): Prisma.AccountWhereInput {
  const scope = scopeFor(user.role, "records.view");
  if (scope === "all") {
    const line = reportingLine(user);
    return line ? { ownerId: { in: [...line] } } : {};
  }
  if (scope === "team" && user.teamId) {
    // Teams belong to a membership, so the owner's team is the one they have in this organisation.
    return {
      owner: {
        memberships: { some: { organisationId: user.organisationId, teamId: user.teamId } },
      },
    };
  }
  if (scope === "none") return { id: { in: [] } };
  return { ownerId: user.id };
}

/**
 * Where-clause for reading opportunities: a deal is visible through its account, and also to
 * the person (or team) it is assigned to, so a deal handed to a rep on someone else's account
 * still shows on their board and opens from their notification.
 */
export function opportunityReadFilter(user: RbacUser): Prisma.OpportunityWhereInput {
  return narrowed(user, opportunityScope(user));
}

function opportunityScope(user: RbacUser): Prisma.OpportunityWhereInput {
  const scope = scopeFor(user.role, "records.view");
  if (scope === "all") {
    const line = reportingLine(user);
    return line ? { OR: [{ account: accountScope(user) }, { ownerId: { in: [...line] } }] } : {};
  }
  if (scope === "none") return { id: { in: [] } };
  const assigned: Prisma.OpportunityWhereInput =
    scope === "team" && user.teamId
      ? {
          owner: {
            memberships: { some: { organisationId: user.organisationId, teamId: user.teamId } },
          },
        }
      : { ownerId: user.id };
  return { OR: [{ account: accountScope(user) }, assigned] };
}

/** Whether the user may edit an account or opportunity with this owner. */
export function canEditRecord(user: RbacUser, record: { ownerId: string }): boolean {
  const scope = scopeFor(user.role, "records.edit");
  if (scope === "all") {
    const line = reportingLine(user);
    return !line || line.includes(record.ownerId);
  }
  return scope === "own" && record.ownerId === user.id;
}

/** Throws UNAUTHENTICATED / FORBIDDEN; returns the user when the capability is granted. */
export function assertCan<U extends { role: Role }>(user: U | null, capability: Capability): U {
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  if (!can(user, capability)) throw new AppError("FORBIDDEN", "You do not have access to this.");
  return user;
}

export function assertRole<U extends { role: Role }>(user: U | null, roles: readonly Role[]): U {
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  if (!roles.includes(user.role)) {
    throw new AppError("FORBIDDEN", "You do not have access to this.");
  }
  return user;
}

/** Modules that need a capability beyond signing in (Settings holds users, audit, API keys). */
const NAV_CAPABILITY: Partial<Record<string, Capability>> = { "/settings": "admin.manage" };

export function capabilityForPath(href: string): Capability | undefined {
  return NAV_CAPABILITY[href];
}

/** The nav items this role may open (TC-01). */
export function navFor(role: Role, nav: NavItem[] = primaryNav): NavItem[] {
  return nav.filter((item) => {
    const capability = NAV_CAPABILITY[item.href];
    return !capability || scopeFor(role, capability) !== "none";
  });
}
