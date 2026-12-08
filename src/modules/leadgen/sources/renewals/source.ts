// leadgen source `renewals` (E13-17): reads the organisation's own contracts through its tenant
// client (ADR-005) and returns one RENEWAL item per contract due a renewal lead. A contract that
// already has an open renewal lead, or an open renewal deal, gives nothing.

import "server-only";

import { LeadKind } from "@prisma/client";

import { formatFor } from "@/lib/format";
import { getOrganisationLocale } from "@/lib/organisation";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import { JOINABLE_STATUSES } from "../../store";

import type { SourceRunner } from "../types";

import { renewalDueIn, renewalItem } from "./service";

const DAY_MS = 86_400_000;
/** Notice periods are read up to a year ahead; a longer one starts a year before the end. */
const MAX_NOTICE_DAYS = 366;

export const run: SourceRunner = async (ctx) => {
  const { db, now } = ctx;
  const contracts = await db.contract.findMany({
    where: {
      status: { in: ["SIGNED", "ACTIVE"] },
      terminatedAt: null,
      renewal: { is: null },
      endDate: {
        gte: new Date(now.getTime() - DAY_MS),
        lte: new Date(now.getTime() + MAX_NOTICE_DAYS * DAY_MS),
      },
    },
    select: {
      id: true,
      title: true,
      status: true,
      annualValue: true,
      endDate: true,
      renewalNoticeDays: true,
      terminatedAt: true,
      accountId: true,
      account: { select: { name: true } },
      renewal: { select: { id: true } },
    },
    orderBy: { endDate: "asc" },
  });
  const due = contracts.flatMap((c) => {
    const days = renewalDueIn(c, now);
    return days === null ? [] : [{ ...c, days }];
  });
  if (!due.length) return [];

  const ids = due.map((c) => c.id);
  const open = await db.lead.findMany({
    where: {
      kind: LeadKind.RENEWAL,
      status: { in: [...JOINABLE_STATUSES] },
      OR: [
        { contractId: { in: ids } },
        // A second contract on the same account joins the first one's lead (ingestLead merges
        // signals about the same company); its evidence names the contract.
        ...ids.map((id) => ({ evidence: { some: { url: { contains: `open=${id}&` } } } })),
      ],
    },
    select: { contractId: true, evidence: { select: { url: true } } },
  });
  const covered = new Set<string>();
  for (const l of open) {
    if (l.contractId) covered.add(l.contractId);
    for (const e of l.evidence) {
      const id = /open=([^&]+)&/.exec(e.url ?? "")?.[1];
      if (id) covered.add(id);
    }
  }
  // An open renewal deal: one converted from a renewal lead on the contract, or the deal the
  // contract's renewal created (a renewed contract is already skipped above).
  const converted = await db.lead.findMany({
    where: {
      kind: LeadKind.RENEWAL,
      contractId: { in: ids },
      convertedOpportunityId: { not: null },
    },
    select: { contractId: true, convertedOpportunityId: true },
  });
  const openDeals = new Set(
    (
      await db.opportunity.findMany({
        where: {
          id: {
            in: converted.flatMap((l) =>
              l.convertedOpportunityId ? [l.convertedOpportunityId] : [],
            ),
          },
          stage: OPEN_STAGE_FILTER,
        },
        select: { id: true },
      })
    ).map((o) => o.id),
  );
  for (const l of converted) {
    if (l.contractId && l.convertedOpportunityId && openDeals.has(l.convertedOpportunityId)) {
      covered.add(l.contractId);
    }
  }

  const fmt = formatFor(await getOrganisationLocale(ctx.organisationId));
  return due
    .filter((c) => !covered.has(c.id))
    .map((c) =>
      renewalItem(
        {
          id: c.id,
          title: c.title,
          annualValue: c.annualValue,
          endDate: c.endDate,
          accountId: c.accountId,
          accountName: c.account.name,
        },
        c.days,
        fmt,
      ),
    );
};
