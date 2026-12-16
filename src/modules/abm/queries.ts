// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Apply row-level filters here: reps see own + team records.

import "server-only";

import type { Prisma } from "@prisma/client";

import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import { toISODate } from "@/lib/dates";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { featureEnabled } from "@/modules/industry/queries";
import {
  accountReadFilter,
  assertCan,
  can,
  canEditRecord,
  type RbacUser,
  opportunityReadFilter,
} from "@/lib/rbac";

import {
  committeeCoverage,
  countByTier,
  filterStrategic,
  keyAccountSummary,
  parsePlaybook,
  planText,
  sortStrategic,
  toMemberView,
  toStrategicRow,
} from "./service";
import {
  STRATEGIC_TIERS,
  type AbmAccountDetail,
  type AbmParams,
  type CommitteeView,
  type StrategicListResult,
} from "./types";

type AbmUser = RbacUser;

function strategicScope(user: AbmUser): Prisma.AccountWhereInput {
  return { AND: [accountReadFilter(user), { tier: { in: [...STRATEGIC_TIERS] } }] };
}

/**
 * The key accounts tab (E3-03, page review 16 Dec 2026): Tier 1 and Tier 2 only, for the roles
 * that run ABM (ADMIN, MANAGER, MARKETING; anyone else is FORBIDDEN). Each row carries ARR, open
 * pipeline, committee coverage on the biggest open deal and plan progress (overdue counted
 * against `now` in the organisation's zone). Aggregates come from service.ts, and search, filters
 * and sort run in memory: key accounts are a few dozen at most.
 */
export async function listStrategicAccounts(
  user: AbmUser,
  params: AbmParams,
  now: Date = new Date(),
): Promise<StrategicListResult> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "abm.manage");
  const [accounts, { timeZone }, committeeOn] = await Promise.all([
    db.account.findMany({
      where: strategicScope(user),
      select: {
        id: true,
        name: true,
        city: true,
        sector: true,
        sectorOption: { select: { name: true } },
        tier: true,
        engagementScore: true,
        ownerId: true,
        owner: { select: { name: true } },
        subscriptions: { select: { annualValue: true, active: true } },
        opportunities: {
          select: {
            id: true,
            name: true,
            amount: true,
            stage: true,
            committee: { select: { role: true } },
          },
        },
        accountPlan: { select: { playbook: true } },
      },
    }),
    getOrganisationLocale(user.organisationId),
    featureEnabled(user.organisationId, "buyingCommittee"),
  ]);
  const ctx = { today: toISODate(now, { timeZone }), committeeOn };
  const all = accounts.map((a) => toStrategicRow(a, ctx));
  // The tier tabs count what the other filters leave, before the tier itself narrows it.
  const base = filterStrategic(all, { ...params, tier: [] }, user.id);
  const rows = sortStrategic(filterStrategic(base, params, user.id), params.sort, params.dir);
  return {
    rows,
    total: rows.length,
    grandTotal: all.length,
    tierCounts: countByTier(base),
    attentionCount: all.filter((r) => r.attention.length > 0).length,
    summary: keyAccountSummary(all),
  };
}

const MEMBER_SELECT = {
  id: true,
  contactId: true,
  role: true,
  engaged: true,
  contact: { select: { firstName: true, lastName: true, title: true, stance: true } },
} as const;

/**
 * The ABM drawer (E3-03): a strategic account's open deals with their buying committees, and
 * its account plan. Null when the account is missing, not visible, or not Tier 1 or 2.
 */
export async function getAbmAccount(
  user: AbmUser,
  accountId: string,
): Promise<AbmAccountDetail | null> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "abm.manage");
  const a = await db.account.findFirst({
    where: { AND: [strategicScope(user), { id: accountId }] },
    select: {
      id: true,
      name: true,
      sector: true,
      sectorOption: { select: { name: true } },
      tier: true,
      owner: { select: { name: true } },
      accountPlan: {
        select: { objectives: true, strategy: true, playbook: true, updatedAt: true },
      },
      contacts: {
        select: { id: true, firstName: true, lastName: true },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      },
      opportunities: {
        where: { stage: OPEN_STAGE_FILTER },
        orderBy: [{ amount: "desc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          stage: true,
          amount: true,
          ownerId: true,
          committee: { select: MEMBER_SELECT },
        },
      },
    },
  });
  if (!a) return null;
  const contacts = a.contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}` }));
  return {
    id: a.id,
    name: a.name,
    sector: a.sector,
    sectorName: a.sectorOption.name,
    tier: a.tier,
    owner: a.owner.name,
    plan: a.accountPlan
      ? {
          objectives: planText(a.accountPlan.objectives),
          strategy: planText(a.accountPlan.strategy),
          playbook: parsePlaybook(a.accountPlan.playbook),
          updatedAt: a.accountPlan.updatedAt,
        }
      : null,
    deals: a.opportunities.map((o) => ({
      id: o.id,
      name: o.name,
      stage: o.stage,
      amount: o.amount,
      committee: committeeView(user, o, contacts),
    })),
  };
}

function committeeView(
  user: AbmUser,
  o: { id: string; ownerId: string; committee: Parameters<typeof toMemberView>[0][] },
  contacts: { id: string; name: string }[],
): CommitteeView {
  return {
    opportunityId: o.id,
    members: o.committee.map(toMemberView),
    contacts,
    coverage: committeeCoverage(o.committee),
    canEdit: can(user, "records.edit") && canEditRecord(user, o),
  };
}

/**
 * One deal's buying committee for the opportunity drawer (E3-02), with the account's contacts
 * to add from. Null when the deal is missing or not visible to this user.
 */
export async function getCommitteeView(
  user: AbmUser,
  opportunityId: string,
): Promise<CommitteeView | null> {
  const db = tenantDb(user.organisationId);
  const o = await db.opportunity.findFirst({
    where: { id: opportunityId, ...opportunityReadFilter(user) },
    select: {
      id: true,
      ownerId: true,
      committee: { select: MEMBER_SELECT },
      account: {
        select: {
          contacts: {
            select: { id: true, firstName: true, lastName: true },
            orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
          },
        },
      },
    },
  });
  if (!o) return null;
  const contacts = o.account.contacts.map((c) => ({
    id: c.id,
    name: `${c.firstName} ${c.lastName}`,
  }));
  return committeeView(user, o, contacts);
}
