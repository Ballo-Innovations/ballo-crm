// assist module - what the smart forms read (E5-10, E5-11). Only records the user can see, in
// their own organisation (tenantDb plus the screens' role filters). Nothing here writes.

import "server-only";

import { LeadStatus } from "@prisma/client";

import { accountReadFilter, assertCan, opportunityReadFilter, type RbacUser } from "@/lib/rbac";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { listRecommendations } from "@/modules/intelligence/queries";
import { companySearchWord, sameCompany } from "@/modules/leadgen/service";
import { getStageLabels, leadReadFilter } from "@/modules/pipeline/queries";
import { LOST_STAGE, OPEN_STAGE_FILTER, WON_STAGE } from "@/modules/pipeline/types";

import { amountRange, defaultCloseDate, typicalCycleDays } from "./service";
import type { DealHints, DuplicateHint, LeadHints } from "./types";

/** How many recent deals feed the typical cycle and value. */
const SAMPLE = 50;
const MAX_PRODUCTS = 3;

const words = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

/**
 * Defaults and suggestions for the new-deal form. With an account: its similar deals, its
 * recommended products, its open deals and contacts. Without one: the organisation's.
 */
export async function getDealHints(
  user: RbacUser,
  accountId: string | null,
  now: Date = new Date(),
): Promise<DealHints> {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const visible = opportunityReadFilter(user);
  const account = accountId
    ? await db.account.findFirst({
        where: { AND: [accountReadFilter(user), { id: accountId }] },
        select: { id: true },
      })
    : null;

  const [won, accountDeals, orgDeals, open, contactCount, recs, labels] = await Promise.all([
    db.opportunity.findMany({
      where: { AND: [visible, { stage: WON_STAGE, wonAt: { not: null } }] },
      orderBy: { wonAt: "desc" },
      take: SAMPLE,
      select: { createdAt: true, wonAt: true },
    }),
    account
      ? db.opportunity.findMany({
          where: { AND: [visible, { accountId: account.id, stage: { not: LOST_STAGE } }] },
          orderBy: { createdAt: "desc" },
          take: SAMPLE,
          select: { amount: true },
        })
      : [],
    db.opportunity.findMany({
      where: { AND: [visible, { stage: { not: LOST_STAGE } }] },
      orderBy: { createdAt: "desc" },
      take: SAMPLE,
      select: { amount: true },
    }),
    account
      ? db.opportunity.findMany({
          where: { AND: [visible, { accountId: account.id, stage: OPEN_STAGE_FILTER }] },
          select: { id: true, name: true, stage: true },
        })
      : [],
    account ? db.contact.count({ where: { accountId: account.id } }) : null,
    account ? listRecommendations(user, account.id, now).catch(() => null) : null,
    getStageLabels(user),
  ]);

  const { currency, unit } = await getOrganisationLocale(user.organisationId);
  const cycle = typicalCycleDays(won.map((w) => ({ createdAt: w.createdAt, closedAt: w.wonAt! })));
  const close = defaultCloseDate(now, cycle);
  return {
    closeDate: close.date,
    closeDateReason: close.reason,
    amount:
      amountRange(
        accountDeals.map((d) => d.amount),
        currency,
        unit !== undefined,
      ) ??
      amountRange(
        orgDeals.map((d) => d.amount),
        currency,
        unit !== undefined,
      ),
    products: (recs ?? [])
      .slice(0, MAX_PRODUCTS)
      .map((r) => ({ code: r.productCode, name: r.productName })),
    openDeals: open.map((d) => ({ id: d.id, name: d.name, stage: labels[d.stage] })),
    contactCount,
  };
}

/**
 * Leads and accounts the user can see with the same company (ignoring case, punctuation and
 * legal suffixes) or a lead with the same email. Rejected leads do not count.
 */
export async function getLeadHints(
  user: RbacUser,
  input: { company: string; email: string },
): Promise<LeadHints> {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const word = companySearchWord(input.company);
  const email = input.email.trim().toLowerCase();
  if (!word && !email) return { duplicates: [] };

  const [leadFilter, accounts] = await Promise.all([
    leadReadFilter(user),
    word
      ? db.account.findMany({
          where: {
            AND: [accountReadFilter(user), { name: { contains: word, mode: "insensitive" } }],
          },
          take: 20,
          select: { id: true, name: true },
        })
      : [],
  ]);
  const leadRows = await db.lead.findMany({
    where: {
      AND: [
        leadFilter,
        { status: { not: LeadStatus.REJECTED } },
        {
          OR: [
            ...(word ? [{ company: { contains: word, mode: "insensitive" as const } }] : []),
            ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
          ],
        },
      ],
    },
    take: 20,
    orderBy: { createdAt: "desc" },
    select: { id: true, company: true, email: true, status: true },
  });

  const duplicates: DuplicateHint[] = [];
  for (const a of accounts) {
    if (sameCompany(input.company, a.name)) {
      duplicates.push({
        id: a.id,
        label: a.name,
        detail: "Account",
        href: `/accounts?open=${a.id}`,
      });
    }
  }
  for (const l of leadRows) {
    const byEmail = !!email && l.email?.toLowerCase() === email;
    if (byEmail || sameCompany(input.company, l.company)) {
      duplicates.push({
        id: l.id,
        label: l.company,
        detail: `Lead, ${words(l.status)}${byEmail ? ", same email" : ""}`,
        href: `/leads?open=${l.id}`,
      });
    }
  }
  return { duplicates: duplicates.slice(0, 3) };
}
