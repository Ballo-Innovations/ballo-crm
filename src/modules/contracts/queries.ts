// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Contracts are visible to whoever can see their account.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { openCasesByAccount } from "@/modules/cases/queries";
import { db as platformDb } from "@/lib/db";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter, can } from "@/lib/rbac";
import { WON_STAGE } from "@/modules/pipeline/types";

import { generateNarrativeResult } from "@/lib/llm";

import { appUrl } from "./links";
import { acceptSummary, buildSummaryPrompt, summaryFallback, summaryTask } from "./summary";
import { parseEmailTemplates, type ContractEmailTemplates } from "./emails";
import {
  CONTRACT_FILTERS,
  contractRisks,
  contractTotals,
  daysUntil,
  extractMergeFields,
  prefillValues,
  renderContract,
  onRenewalsPage,
  renewalBucket,
  renewalMark,
  renewalStage,
  renewalsDue,
  signingState,
  sortCases,
  sortRenewals,
  templateSummary,
  wordingDiffers,
  type ContractFilter,
  type ContractSort,
} from "./service";
import type {
  AccountOption,
  ContractDetail,
  ContractEvent,
  ContractRow,
  MergeValues,
  RenewalCaseView,
  RenewalDraftView,
  RenewalItem,
  RenewalMark,
  RenewalRow,
  SigningView,
  TemplateDetail,
  TemplateOption,
  TemplateRow,
  TemplateVersion,
} from "./types";
import { CONTRACT_STATUS_LABEL } from "./types";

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

export type ContractTotals = ReturnType<typeof contractTotals>;

export async function listContracts(
  user: SessionUser,
  q = "",
  opts: {
    filter?: ContractFilter;
    sort?: { key: ContractSort; dir: "asc" | "desc" };
    now?: Date;
  } = {},
): Promise<{
  rows: ContractRow[];
  total: number;
  totals: ContractTotals;
  counts: Record<ContractFilter, number>;
}> {
  const db = tenantDb(user.organisationId);
  const now = opts.now ?? new Date();
  const filter = opts.filter ?? "all";
  const sort = opts.sort ?? { key: "updated", dir: "desc" };
  const search = q.trim();
  const statuses = CONTRACT_FILTERS[filter].statuses;
  const where: Prisma.ContractWhereInput = {
    AND: [
      visible(user),
      statuses ? { status: { in: statuses } } : {},
      filter === "renewing"
        ? { endDate: { gte: now, lte: new Date(now.getTime() + 91 * 86_400_000) } }
        : {},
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
  const orderBy: Prisma.ContractOrderByWithRelationInput =
    sort.key === "value"
      ? { annualValue: sort.dir }
      : sort.key === "ends"
        ? { endDate: sort.dir }
        : sort.key === "title"
          ? { title: sort.dir }
          : { updatedAt: sort.dir };
  const [rows, all] = await Promise.all([
    db.contract.findMany({ where, select: ROW, orderBy: [orderBy, { id: "asc" }], take: 200 }),
    db.contract.findMany({
      where: visible(user),
      select: { status: true, annualValue: true, endDate: true },
    }),
  ]);
  const counts = Object.fromEntries(
    (Object.keys(CONTRACT_FILTERS) as ContractFilter[]).map((f) => {
      const st = CONTRACT_FILTERS[f].statuses;
      return [
        f,
        all.filter(
          (c) =>
            (!st || st.includes(c.status)) &&
            (f !== "renewing" || renewalMark(daysUntil(c.endDate, now)) !== null),
        ).length,
      ];
    }),
  ) as Record<ContractFilter, number>;
  return { rows: rows.map(toRow), total: all.length, totals: contractTotals(all, now), counts };
}

/** The contract's story for the drawer, from its own dates and the audit trail. */
function eventsOf(
  c: {
    createdAt: Date;
    voidedAt: Date | null;
    voidReason: string | null;
    terminatedAt: Date | null;
    terminationReason: string | null;
    signers: {
      name: string;
      sentAt: Date | null;
      viewedAt: Date | null;
      signedAt: Date | null;
      remindedAt: Date | null;
      reminderCount: number;
    }[];
  },
  audit: { at: Date; after: Prisma.JsonValue }[],
): ContractEvent[] {
  const ev: { at: Date; text: string }[] = [{ at: c.createdAt, text: "Draft created" }];
  for (const a of audit) {
    const after = (a.after ?? {}) as Record<string, unknown>;
    if (after.pdfKey) ev.push({ at: a.at, text: "PDF generated" });
    if (after.wording) ev.push({ at: a.at, text: "Wording edited" });
    if (after.status === "SENT") ev.push({ at: a.at, text: "Sent for signature" });
    if (typeof after.resentTo === "string")
      ev.push({ at: a.at, text: `New link sent to ${after.resentTo}` });
    if (after.by === "schedule" && typeof after.status === "string") {
      ev.push({
        at: a.at,
        text: `Became ${CONTRACT_STATUS_LABEL[after.status as keyof typeof CONTRACT_STATUS_LABEL]?.toLowerCase() ?? after.status}`,
      });
    }
  }
  for (const s of c.signers) {
    if (s.viewedAt) ev.push({ at: s.viewedAt, text: `${s.name} opened the contract` });
    if (s.remindedAt)
      ev.push({ at: s.remindedAt, text: `Reminder ${s.reminderCount} sent to ${s.name}` });
    if (s.signedAt) ev.push({ at: s.signedAt, text: `${s.name} signed` });
  }
  if (c.voidedAt) ev.push({ at: c.voidedAt, text: `Cancelled: ${c.voidReason ?? ""}`.trim() });
  if (c.terminatedAt)
    ev.push({ at: c.terminatedAt, text: `Terminated: ${c.terminationReason ?? ""}`.trim() });
  return ev
    .sort((x, y) => y.at.getTime() - x.at.getTime())
    .map((e) => ({ at: e.at.toISOString(), text: e.text }));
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
      accountingRef: true,
      mergeData: true,
      body: true,
      templateId: true,
      templateVersion: true,
      createdAt: true,
      voidedAt: true,
      voidReason: true,
      terminatedAt: true,
      terminationReason: true,
      renewedFrom: { select: { id: true, title: true } },
      renewal: { select: { id: true, title: true, status: true } },
      template: { select: { name: true, body: true, version: true } },
      signers: { orderBy: { order: "asc" } },
    },
  });
  if (!c) return null;
  const sender = can(user, "contracts.send");
  const now = new Date();
  const body = c.body ?? c.template.body;
  const values = mergeOf(c.mergeData);
  // Only comparable while the template is still at the version the contract was made from.
  const wordingChanged =
    c.body !== null &&
    c.templateVersion === c.template.version &&
    wordingDiffers(c.body, c.template.body);
  const audit = await db.auditLog.findMany({
    where: { entity: "Contract", entityId: c.id },
    select: { at: true, after: true },
    orderBy: { at: "asc" },
    take: 100,
  });
  return {
    ...toRow(c),
    opportunityId: c.opportunityId,
    opportunityName: c.opportunity?.name ?? null,
    text: renderContract(body, values, (await getOrganisationLocale(user.organisationId)).currency)
      .text,
    hasSignedPdf: !!c.signedPdfKey,
    accountingRef: c.accountingRef,
    createdAt: c.createdAt.toISOString(),
    templateId: c.templateId,
    templateVersion: c.templateVersion,
    body,
    wordingChanged,
    values,
    fields: extractMergeFields(body),
    voidedAt: c.voidedAt?.toISOString() ?? null,
    voidReason: c.voidReason,
    terminatedAt: c.terminatedAt?.toISOString() ?? null,
    terminationReason: c.terminationReason,
    renewedFrom: c.renewedFrom,
    renewal: c.renewal,
    risks:
      c.status === "DRAFT"
        ? [
            ...(wordingChanged
              ? [
                  {
                    key: "wording",
                    level: "medium" as const,
                    text: "The wording was edited on this contract and no longer matches the template.",
                  },
                ]
              : []),
            ...contractRisks(values, c),
          ]
        : [],
    events: eventsOf(c, audit),
    signers: c.signers.map((s) => {
      const state = signingState(s, c.status, c.signers, now);
      return {
        id: s.id,
        name: s.name,
        email: s.email,
        order: s.order,
        signedAt: s.signedAt?.toISOString() ?? null,
        sentAt: s.sentAt?.toISOString() ?? null,
        viewedAt: s.viewedAt?.toISOString() ?? null,
        expiresAt: s.expiresAt?.toISOString() ?? null,
        reminderCount: s.reminderCount,
        state,
        link: sender && state === "ready" ? `${appUrl()}/sign/${s.token}` : null,
      };
    }),
  };
}

/** For a signer's own download of the signed copy, by their link (once everyone has signed). */
export async function signedFileForToken(token: string) {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const s = await platformDb.signer.findUnique({
    where: { token },
    select: {
      signedAt: true,
      contract: {
        select: {
          title: true,
          status: true,
          signedPdfKey: true,
          signers: { select: { signedAt: true } },
        },
      },
    },
  });
  if (!s?.signedAt || !s.contract.signedPdfKey || s.contract.status === "VOIDED") return null;
  if (!s.contract.signers.every((x) => x.signedAt)) return null;
  return { title: s.contract.title, key: s.contract.signedPdfKey };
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
  const rows = await db.contractTemplate.findMany({
    where: { archivedAt: null },
    orderBy: { name: "asc" },
  });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    body: t.body,
    fields: extractMergeFields(t.body),
    summary: templateSummary(t.body),
  }));
}

/** Settings: every template, archived ones too, with how many contracts use each. */
export async function listTemplateRows(user: SessionUser): Promise<TemplateRow[]> {
  const db = tenantDb(user.organisationId);
  const rows = await db.contractTemplate.findMany({
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
    include: { _count: { select: { contracts: true } } },
  });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    body: t.body,
    fields: extractMergeFields(t.body),
    summary: templateSummary(t.body),
    version: t.version,
    archived: !!t.archivedAt,
    contracts: t._count.contracts,
    updatedAt: t.updatedAt.toISOString(),
  }));
}

/**
 * One template for the studio, with its saved texts newest first. Older texts come from the
 * audit trail, which keeps the text a version replaced; versions saved before that have none.
 */
export async function getTemplate(user: SessionUser, id: string): Promise<TemplateDetail | null> {
  if (!can(user, "admin.manage")) return null;
  const db = tenantDb(user.organisationId);
  const t = await db.contractTemplate.findUnique({
    where: { id },
    include: { _count: { select: { contracts: true } } },
  });
  if (!t) return null;
  const audit = await db.auditLog.findMany({
    where: { entity: "ContractTemplate", entityId: t.id },
    select: { at: true, before: true, after: true, actor: { select: { name: true } } },
    orderBy: { at: "desc" },
    take: 200,
  });
  const obj = (v: Prisma.JsonValue | null) =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  // Each version's text is what the next save replaced; who and when come from the save that made it.
  const made = new Map<number, { at: Date; by: string | null }>();
  const texts = new Map<number, string>();
  for (const a of audit) {
    const before = obj(a.before);
    const after = obj(a.after);
    if (typeof after.version === "number" && !made.has(after.version)) {
      made.set(after.version, { at: a.at, by: a.actor?.name ?? null });
    }
    if (typeof before.version === "number" && typeof before.body === "string") {
      texts.set(before.version, before.body);
    }
  }
  const versions: TemplateVersion[] = [];
  for (let v = t.version; v >= 1; v--) {
    const m = made.get(v);
    versions.push({
      version: v,
      at: (m?.at ?? t.updatedAt).toISOString(),
      by: m?.by ?? null,
      body: v === t.version ? t.body : (texts.get(v) ?? null),
      current: v === t.version,
    });
  }
  return {
    id: t.id,
    name: t.name,
    body: t.body,
    fields: extractMergeFields(t.body),
    summary: templateSummary(t.body),
    version: t.version,
    archived: !!t.archivedAt,
    contracts: t._count.contracts,
    updatedAt: t.updatedAt.toISOString(),
    versions,
  };
}

export async function getEmailTemplates(user: SessionUser): Promise<ContractEmailTemplates> {
  const org = await platformDb.organisation.findUnique({
    where: { id: user.organisationId },
    select: { contractEmailTemplates: true },
  });
  return parseEmailTemplates(org?.contractEmailTemplates ?? null);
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
          OR: [{ stage: WON_STAGE }, { quotes: { some: { status: "ACCEPTED" } } }],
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
      currency: (await getOrganisationLocale(user.organisationId)).currency,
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
    select: { ...ROW, renewal: { select: { id: true, status: true } } },
  });
  const due = renewalsDue(rows, now);
  const cases = await openCasesByAccount(db, [...new Set(due.map((r) => r.accountId))]);
  return due.map((r) => ({
    ...toRow(r),
    days: r.days,
    mark: r.mark,
    openCases: cases.get(r.accountId) ?? [],
    renewal: r.renewal,
  }));
}

/** A renewal draft's signers as the renewals page needs them (their state needs the expiry). */
const RENEWAL_DRAFT = {
  id: true,
  title: true,
  status: true,
  startDate: true,
  endDate: true,
  createdAt: true,
  opportunityId: true,
  signers: {
    select: {
      id: true,
      name: true,
      order: true,
      signedAt: true,
      sentAt: true,
      viewedAt: true,
      expiresAt: true,
    },
    orderBy: { order: "asc" },
  },
} satisfies Prisma.ContractSelect;

/** Renewal drafts that are not signed: a contract that ended with one of these has lapsed. */
const UNSIGNED_RENEWAL = ["DRAFT", "SENT", "PARTIALLY_SIGNED", "VOIDED"] as const;

/**
 * The renewals page (page review, 16 Dec 2026): signed and active contracts ending within 90
 * days, and lapsed ones (ended without a signed renewal), which stay until they are renewed.
 * Each comes with its renewal draft and signers, the account owner, the customer's signatory
 * and the account's open support cases, the most severe first. Soonest end first.
 */
export async function listRenewalWork(user: SessionUser, now = new Date()): Promise<RenewalItem[]> {
  const db = tenantDb(user.organisationId);
  const rows = await db.contract.findMany({
    where: {
      AND: [
        visible(user),
        { status: { in: ["SIGNED", "ACTIVE", "EXPIRED"] } },
        { endDate: { lte: new Date(now.getTime() + 91 * 86_400_000) } },
        {
          OR: [
            { endDate: { gte: new Date(now.getTime() - 86_400_000) } },
            { renewal: { is: null } },
            { renewal: { status: { in: [...UNSIGNED_RENEWAL] } } },
          ],
        },
      ],
    },
    select: {
      ...ROW,
      mergeData: true,
      renewalNotifiedMark: true,
      account: { select: { name: true, owner: { select: { id: true, name: true } } } },
      renewal: { select: RENEWAL_DRAFT },
    },
  });
  const items = rows.flatMap((c) => {
    const days = daysUntil(c.endDate, now);
    const stage = renewalStage(c.renewal?.status);
    const bucket = renewalBucket(days);
    if (!bucket || !onRenewalsPage({ status: c.status, days, stage })) return [];
    return [{ c, days, stage, bucket }];
  });
  const cases = await openCaseDetails(db, [...new Set(items.map((i) => i.c.accountId))]);
  return sortRenewals(
    items.map(({ c, days, stage, bucket }): RenewalItem => {
      const values = mergeOf(c.mergeData);
      const signatory = values.customerSignatory?.trim();
      const r = stage === "none" ? null : c.renewal;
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
        days,
        bucket,
        stage,
        notifiedMark: (c.renewalNotifiedMark as RenewalMark | null) ?? null,
        owner: c.account.owner,
        signatory: signatory
          ? { name: signatory, title: values.customerTitle?.trim() ?? "" }
          : null,
        cases: cases.get(c.accountId) ?? [],
        renewal: r ? renewalDraftView(r, now) : null,
      };
    }),
  );
}

type RenewalDraftData = Prisma.ContractGetPayload<{ select: typeof RENEWAL_DRAFT }>;

function renewalDraftView(r: RenewalDraftData, now: Date): RenewalDraftView {
  const sent = r.signers.map((s) => s.sentAt).filter((d): d is Date => !!d);
  const signed = r.signers.map((s) => s.signedAt).filter((d): d is Date => !!d);
  const earliest = (ds: Date[]) => (ds.length ? new Date(Math.min(...ds.map(Number))) : null);
  const latest = (ds: Date[]) => (ds.length ? new Date(Math.max(...ds.map(Number))) : null);
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    startDate: r.startDate.toISOString(),
    endDate: r.endDate.toISOString(),
    createdAt: r.createdAt.toISOString(),
    dealId: r.opportunityId,
    sentAt: iso(earliest(sent)),
    signedAt: renewalStage(r.status) === "signed" ? iso(latest(signed)) : null,
    signers: r.signers.map((s) => ({
      id: s.id,
      name: s.name,
      order: s.order,
      state: signingState(s, r.status, r.signers, now),
      sentAt: iso(s.sentAt),
      viewedAt: iso(s.viewedAt),
      signedAt: iso(s.signedAt),
    })),
  };
}

/** The accounts' open (not resolved) support cases, the most severe first, then the oldest. */
async function openCaseDetails(
  db: ReturnType<typeof tenantDb>,
  accountIds: readonly string[],
): Promise<Map<string, RenewalCaseView[]>> {
  const out = new Map<string, RenewalCaseView[]>();
  if (!accountIds.length) return out;
  const open = await db.supportCase.findMany({
    where: { accountId: { in: [...accountIds] }, status: { not: "RESOLVED" } },
    select: { id: true, accountId: true, subject: true, severity: true, status: true, openedAt: true },
  });
  for (const { accountId, openedAt, ...c } of open) {
    out.set(accountId, [...(out.get(accountId) ?? []), { ...c, openedAt: openedAt.toISOString() }]);
  }
  for (const [k, v] of out) out.set(k, sortCases(v));
  return out;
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
          body: true,
          signedPdfKey: true,
          organisation: { select: { name: true } },
          template: { select: { body: true } },
          signers: { select: { signedAt: true, order: true } },
        },
      },
    },
  });
  if (!s) return null;
  const c = s.contract;
  const allSigned = c.signers.every((x) => x.signedAt);
  const { currency, timeZone } = await getOrganisationLocale(s.organisationId);
  return {
    state: signingState(s, c.status, c.signers, new Date()),
    orgName: c.organisation.name,
    signedPdf: allSigned && !!c.signedPdfKey && !!s.signedAt && c.status !== "VOIDED",
    signer: { name: s.name, email: s.email, signedAt: s.signedAt?.toISOString() ?? null },
    contract: {
      title: c.title,
      accountName: c.account.name,
      annualValue: c.annualValue,
      currency,
      timeZone,
      text: renderContract(c.body ?? c.template.body, mergeOf(c.mergeData), currency).text,
    },
    waitingOn: c.signers.filter((x) => !x.signedAt).length,
  };
}

/**
 * The drawer's summary: Brutus words the contract's terms and risk flags, checked against them;
 * the template when Brutus can't be used. Cached per contract text in AiArtifact.
 */
export async function contractSummary(
  user: SessionUser,
  id: string,
  opts: { regenerate?: boolean } = {},
): Promise<{ text: string; ai: boolean } | null> {
  const db = tenantDb(user.organisationId);
  const c = await db.contract.findFirst({
    where: { AND: [visible(user), { id }] },
    select: {
      id: true,
      title: true,
      annualValue: true,
      startDate: true,
      endDate: true,
      mergeData: true,
      account: { select: { name: true } },
      template: { select: { name: true } },
    },
  });
  if (!c) return null;
  const values = mergeOf(c.mergeData);
  const facts = {
    title: c.title,
    accountName: c.account.name,
    templateName: c.template.name,
    annualValue: c.annualValue,
    currency: (await getOrganisationLocale(user.organisationId)).currency,
    startDate: c.startDate,
    endDate: c.endDate,
    values,
    risks: contractRisks(values, c),
  };
  const res = await generateNarrativeResult(user.organisationId, {
    kind: "CONTRACT_SUMMARY",
    refId: c.id,
    prompt: buildSummaryPrompt(facts),
    task: summaryTask(facts),
    fallback: summaryFallback(facts),
    accept: (reply) => acceptSummary(reply, facts),
    regenerate: opts.regenerate,
  });
  return { text: res.text, ai: res.source !== "fallback" && !res.template };
}
