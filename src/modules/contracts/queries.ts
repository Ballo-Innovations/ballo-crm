// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Contracts are visible to whoever can see their account.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { openCasesByAccount } from "@/modules/cases/queries";
import { db as platformDb } from "@/lib/db";
import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter, can } from "@/lib/rbac";

import { appUrl } from "./links";
import {
  extractMergeFields,
  prefillValues,
  renderContract,
  renewalsDue,
  tokenState,
} from "./service";
import type {
  AccountOption,
  ContractDetail,
  ContractRow,
  MergeValues,
  RenewalRow,
  SigningView,
  TemplateOption,
} from "./types";

const ROW = {
  id: true,
  title: true,
  status: true,
  accountId: true,
  annualValue: true,
  startDate: true,
  endDate: true,
  pdfKey: true,
  updatedAt: true,
  account: { select: { name: true } },
  template: { select: { name: true } },
} satisfies Prisma.ContractSelect;

type RowData = Prisma.ContractGetPayload<{ select: typeof ROW }>;

function toRow(c: RowData): ContractRow {
  return {
    id: c.id,
    title: c.title,
    status: c.status,
    accountId: c.accountId,
    accountName: c.account.name,
    templateName: c.template.name,
    annualValue: c.annualValue,
    startDate: c.startDate.toISOString(),
    endDate: c.endDate.toISOString(),
    hasPdf: !!c.pdfKey,
    updatedAt: c.updatedAt.toISOString(),
  };
}

const visible = (user: SessionUser): Prisma.ContractWhereInput => ({
  account: accountReadFilter(user),
});

function mergeOf(json: Prisma.JsonValue): MergeValues {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  return Object.fromEntries(
    Object.entries(json).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
  );
}

export async function listContracts(
  user: SessionUser,
  q = "",
): Promise<{ rows: ContractRow[]; total: number }> {
  const db = tenantDb(user.organisationId);
  const search = q.trim();
  const where: Prisma.ContractWhereInput = {
    AND: [
      visible(user),
      search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { account: { name: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.contract.findMany({ where, select: ROW, orderBy: { updatedAt: "desc" }, take: 200 }),
    db.contract.count({ where: visible(user) }),
  ]);
  return { rows: rows.map(toRow), total };
}

export async function getContract(user: SessionUser, id: string): Promise<ContractDetail | null> {
  const db = tenantDb(user.organisationId);
  const c = await db.contract.findFirst({
    where: { AND: [visible(user), { id }] },
    select: {
      ...ROW,
      opportunityId: true,
      opportunity: { select: { name: true } },
      signedPdfKey: true,
      mergeData: true,
      createdAt: true,
      template: { select: { name: true, body: true } },
      signers: { orderBy: { order: "asc" } },
    },
  });
  if (!c) return null;
  const sender = can(user, "contracts.send");
  return {
    ...toRow(c),
    opportunityId: c.opportunityId,
    opportunityName: c.opportunity?.name ?? null,
    text: renderContract(c.template.body, mergeOf(c.mergeData)).text,
    hasSignedPdf: !!c.signedPdfKey,
    createdAt: c.createdAt.toISOString(),
    signers: c.signers.map((s) => ({
      id: s.id,
      name: s.name,
      email: s.email,
      order: s.order,
      signedAt: s.signedAt?.toISOString() ?? null,
      link: sender && tokenState(s, c.status) === "ready" ? `${appUrl()}/sign/${s.token}` : null,
    })),
  };
}

/** For the download route: the stored file keys of a contract the user can see. */
export async function contractFiles(user: SessionUser, id: string) {
  const db = tenantDb(user.organisationId);
  return db.contract.findFirst({
    where: { AND: [visible(user), { id }] },
    select: { id: true, title: true, pdfKey: true, signedPdfKey: true },
  });
}

export async function listTemplates(user: SessionUser): Promise<TemplateOption[]> {
  const db = tenantDb(user.organisationId);
  const rows = await db.contractTemplate.findMany({ orderBy: { name: "asc" } });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    body: t.body,
    fields: extractMergeFields(t.body),
  }));
}

export async function listAccountOptions(user: SessionUser): Promise<AccountOption[]> {
  const db = tenantDb(user.organisationId);
  return db.account.findMany({
    where: accountReadFilter(user),
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/** Prefill for the merge form: the account and its top contact, plus a won deal's products and value. */
export async function prefillFor(
  user: SessionUser,
  accountId: string,
  opportunityId: string | null,
  today = new Date(),
): Promise<{ values: MergeValues; opportunity: { id: string; name: string } | null } | null> {
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: {
      name: true,
      city: true,
      sectorOption: { select: { name: true } },
      contacts: {
        select: { firstName: true, lastName: true, title: true },
        orderBy: { influence: "desc" },
        take: 1,
      },
    },
  });
  if (!account) return null;
  // A won deal, or one whose buyer accepted a quote (E15-04): its lines carry over.
  const opp = opportunityId
    ? await db.opportunity.findFirst({
        where: {
          id: opportunityId,
          accountId,
          OR: [{ stage: "CLOSED_WON" }, { quotes: { some: { status: "ACCEPTED" } } }],
        },
        select: {
          id: true,
          name: true,
          amount: true,
          productCodes: true,
          quotes: {
            where: { status: "ACCEPTED" },
            orderBy: { decidedAt: "desc" },
            take: 1,
            select: {
              lines: {
                orderBy: { position: "asc" },
                select: { description: true, quantity: true, termMonths: true },
              },
            },
          },
        },
      })
    : null;
  const quoted = opp?.quotes[0]?.lines ?? [];
  const products = quoted.length
    ? quoted.map(
        (l) =>
          `${l.quantity > 1 ? `${l.quantity} x ` : ""}${l.description} (${l.termMonths} months)`,
      )
    : opp?.productCodes.length
      ? (
          await db.product.findMany({
            where: { code: { in: opp.productCodes } },
            select: { code: true, name: true },
          })
        )
          .sort((a, b) => opp.productCodes.indexOf(a.code) - opp.productCodes.indexOf(b.code))
          .map((p) => p.name)
      : undefined;
  const contact = account.contacts[0];
  return {
    values: prefillValues({
      account: {
        name: account.name,
        city: account.city,
        sectorLabel: account.sectorOption.name,
      },
      contact: contact
        ? { name: `${contact.firstName} ${contact.lastName}`, title: contact.title }
        : null,
      products,
      annualValue: opp?.amount ?? null,
      termMonths: quoted.length ? Math.max(...quoted.map((l) => l.termMonths)) : undefined,
      today,
    }),
    opportunity: opp ? { id: opp.id, name: opp.name } : null,
  };
}

/** E7-06: signed and active contracts ending within 90 days, soonest first. */
export async function listRenewals(user: SessionUser, now = new Date()): Promise<RenewalRow[]> {
  const db = tenantDb(user.organisationId);
  const rows = await db.contract.findMany({
    where: {
      AND: [
        visible(user),
        {
          status: { in: ["SIGNED", "ACTIVE"] },
          endDate: { gte: now, lte: new Date(now.getTime() + 91 * 86_400_000) },
        },
      ],
    },
    select: ROW,
  });
  const due = renewalsDue(rows, now);
  const cases = await openCasesByAccount(db, [...new Set(due.map((r) => r.accountId))]);
  return due.map((r) => ({
    ...toRow(r),
    days: r.days,
    mark: r.mark,
    openCases: cases.get(r.accountId) ?? [],
  }));
}

/** The public signing page (no session): only this signer's own details. */
export async function getSigningView(token: string): Promise<SigningView | null> {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  // The token is the secret and is unique across the platform: it names the organisation.
  const s = await platformDb.signer.findUnique({
    where: { token },
    include: {
      contract: {
        select: {
          title: true,
          status: true,
          annualValue: true,
          mergeData: true,
          account: { select: { name: true } },
          template: { select: { body: true } },
          signers: { select: { signedAt: true } },
        },
      },
    },
  });
  if (!s) return null;
  const c = s.contract;
  return {
    state: tokenState(s, c.status),
    signer: { name: s.name, email: s.email, signedAt: s.signedAt?.toISOString() ?? null },
    contract: {
      title: c.title,
      accountName: c.account.name,
      annualValue: c.annualValue,
      text: renderContract(c.template.body, mergeOf(c.mergeData)).text,
    },
    waitingOn: c.signers.filter((x) => !x.signedAt).length,
  };
}
