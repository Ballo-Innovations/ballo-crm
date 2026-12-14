// quotes module - the checked, validated, audited writes (E15-04). Every write goes through
// tenantDb for one organisation; the public link resolves its organisation from the token hash.

import "server-only";

import { Prisma, type QuoteStatus, type Role } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { formatterFor, getOrganisationLocale } from "@/lib/organisation";
import { assertCan, canEditRecord } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { appUrl } from "@/modules/contracts/links";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { recomputeOpportunity } from "@/modules/intelligence/mutations";
import { getAdapter } from "@/modules/integrations/registry";
import type { SafeAdapter } from "@/modules/integrations/types";
import { createNotifications } from "@/modules/notifications/mutations";
import type { NotificationDraft } from "@/modules/notifications/types";
import { loadPricedProducts } from "@/modules/pricing/queries";
import { priceQuote, type LineInput } from "@/modules/pricing/service";
import { emitWebhookEvent } from "@/modules/webhooks/deliver";
import { postChatAlert, pushToAccounting } from "@/modules/connectors/mutations";

import { QUOTE_INCLUDE, lineView, loadDiscountLimits, visibleDeal } from "./queries";
import {
  OPEN_TO_BUYER,
  annualValueOf,
  canMove,
  canSend,
  effectiveStatus,
  APPROVER_ROLES,
  isEditable,
  isExpired,
  limitFor,
  manualDiscountBps,
  needsApproval,
  percentLabel,
  quoteLabel,
  withLink,
} from "./service";
import {
  decideApprovalSchema,
  decideQuoteSchema,
  discountLimitsSchema,
  requestApprovalSchema,
  quoteInputSchema,
  sendQuoteSchema,
  type PublicQuoteView,
  type SendResult,
} from "./types";
import { hashToken, looksLikeToken, newQuoteToken } from "./token";

type Now = { now?: Date };

const notFound = () => new AppError("NOT_FOUND", "That quote isn't available.");

/** The deal, when this user may change it (its owner, or a manager or admin). */
async function editableDeal(db: TenantClient, user: SessionUser, opportunityId: string) {
  assertCan(user, "records.edit");
  const deal = await visibleDeal(db, user, opportunityId);
  if (!canEditRecord(user, deal)) {
    throw new AppError("FORBIDDEN", "Only the deal's owner or a manager can change its quotes.");
  }
  return deal;
}

/** The lines priced by the catalogue's rules (E15-03), as rows ready to store. */
async function priceLines(db: TenantClient, lines: LineInput[]) {
  const codes = [...new Set(lines.map((l) => l.productCode))];
  const products = await loadPricedProducts(db, codes);
  lines.forEach((l, i) => {
    if (!products.some((p) => p.code === l.productCode)) {
      const message = "That product isn't in the catalogue.";
      throw new AppError("VALIDATION", message, { [`lines.${i}.productCode`]: message });
    }
  });
  const priced = priceQuote(products, lines);
  return {
    totals: {
      listTotal: priced.listTotal,
      discountTotal: priced.discountTotal,
      setupTotal: priced.setupTotal,
      total: priced.total,
    },
    rows: priced.lines.map((l, position) => ({
      position,
      productCode: l.productCode,
      description: l.description,
      quantity: l.quantity,
      termMonths: l.termMonths,
      unitPrice: l.unitPrice,
      listTotal: l.listTotal,
      ruleDiscount: l.ruleDiscount,
      manualDiscount: l.manualDiscount,
      setupFee: l.setupFee,
      total: l.total,
      appliedRules: l.applied as unknown as Prisma.InputJsonValue,
    })),
  };
}

const isUniqueClash = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/** A new draft quote on a deal, numbered next in the organisation. */
export async function createQuote(
  user: SessionUser,
  opportunityId: string,
  raw: unknown,
  opts: Now = {},
) {
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const deal = await editableDeal(db, user, opportunityId);
  const data = parseInput(
    quoteInputSchema(now, (await getOrganisationLocale(user.organisationId)).currency),
    raw,
  );
  const { totals, rows } = await priceLines(db, data.lines);

  // Two reps saving at once may pick the same number; the unique key catches it and we retry.
  for (let attempt = 0; ; attempt++) {
    try {
      return await withAudit(
        {
          actor: user,
          entity: "Quote",
          entityId: (q: { id: string }) => q.id,
          action: "CREATE",
          after: (q: Record<string, unknown>) => q,
        },
        async () => {
          const top = await db.quote.aggregate({ _max: { number: true } });
          return db.quote.create({
            data: {
              number: (top._max.number ?? 0) + 1,
              version: 1,
              opportunityId: deal.id,
              validUntil: data.validUntil,
              notes: data.notes || null,
              createdById: user.id,
              ...totals,
              lines: { create: rows },
            },
            select: { id: true, number: true, version: true, status: true, total: true },
          });
        },
      );
    } catch (err) {
      if (attempt < 3 && isUniqueClash(err)) continue;
      throw err;
    }
  }
}

async function quoteOnEditableDeal(db: TenantClient, user: SessionUser, id: string) {
  const quote = await db.quote.findUnique({ where: { id: String(id) }, include: QUOTE_INCLUDE });
  if (!quote) throw notFound();
  const deal = await editableDeal(db, user, quote.opportunityId);
  return { quote, deal };
}

/** Changes a draft. A sent quote is never changed: make a new version instead. */
export async function updateQuote(user: SessionUser, id: string, raw: unknown, opts: Now = {}) {
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const { quote } = await quoteOnEditableDeal(db, user, id);
  if (!isEditable(quote.status)) {
    throw new AppError("CONFLICT", "A sent quote can't be changed. Make a new version instead.");
  }
  const data = parseInput(
    quoteInputSchema(now, (await getOrganisationLocale(user.organisationId)).currency),
    raw,
  );
  const { totals, rows } = await priceLines(db, data.lines);
  return withAudit(
    {
      actor: user,
      entity: "Quote",
      entityId: quote.id,
      action: "UPDATE",
      before: {
        validUntil: quote.validUntil,
        notes: quote.notes,
        total: quote.total,
        lines: quote.lines.map((l) => `${l.quantity} x ${l.productCode} ${l.termMonths}m`),
        status: quote.status,
      },
      after: {
        status: "DRAFT",
        validUntil: data.validUntil,
        notes: data.notes || null,
        total: totals.total,
        lines: rows.map((l) => `${l.quantity} x ${l.productCode} ${l.termMonths}m`),
      },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.quoteLine.deleteMany({ where: { quoteId: quote.id } });
        // E15-05: a changed quote needs approval again; a request still open is withdrawn.
        await tx.quoteApproval.updateMany({
          where: { quoteId: quote.id, status: "PENDING" },
          data: {
            status: "REJECTED",
            comment: "Withdrawn: the quote was changed.",
            decidedAt: now,
          },
        });
        return tx.quote.update({
          where: { id: quote.id },
          data: {
            status: "DRAFT",
            validUntil: data.validUntil,
            notes: data.notes || null,
            ...totals,
            lines: { create: rows },
          },
          select: { id: true, number: true, version: true, status: true, total: true },
        });
      }),
  );
}

/** Deletes a draft; a quote that has been sent stays on record. */
export async function deleteQuote(user: SessionUser, id: string) {
  const db = tenantDb(user.organisationId);
  const { quote } = await quoteOnEditableDeal(db, user, id);
  if (!isEditable(quote.status)) {
    throw new AppError("CONFLICT", "Only a draft can be deleted; a sent quote stays on record.");
  }
  await withAudit(
    {
      actor: user,
      entity: "Quote",
      entityId: quote.id,
      action: "DELETE",
      before: { number: quote.number, version: quote.version, total: quote.total },
    },
    () => db.quote.delete({ where: { id: quote.id } }),
  );
  return { id: quote.id };
}

/**
 * A new version of a sent quote: the same number, version + 1, a draft with the same lines
 * priced again at today's prices. The earlier version stays as it was until the new one is sent.
 */
export async function reviseQuote(user: SessionUser, id: string, opts: Now = {}) {
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const { quote } = await quoteOnEditableDeal(db, user, id);
  if (isEditable(quote.status)) {
    throw new AppError("CONFLICT", "This quote is still a draft: change it directly.");
  }
  const draft = await db.quote.findFirst({
    where: { number: quote.number, status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED"] } },
    select: { id: true },
  });
  if (draft) {
    throw new AppError("CONFLICT", "A draft of the next version already exists. Open that one.");
  }
  const { totals, rows } = await priceLines(
    db,
    quote.lines.map((l) => ({
      productCode: l.productCode,
      quantity: l.quantity,
      termMonths: l.termMonths,
      manualDiscount: l.manualDiscount,
    })),
  );
  // The new version holds as long as the old one did, and at least a week from today.
  const week = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 7);
  const validUntil = new Date(Math.max(quote.validUntil.getTime(), week));
  for (let attempt = 0; ; attempt++) {
    try {
      return await withAudit(
        {
          actor: user,
          entity: "Quote",
          entityId: (q: { id: string }) => q.id,
          action: "CREATE",
          after: (q: Record<string, unknown>) => ({ ...q, revises: quote.id }),
        },
        async () => {
          const top = await db.quote.aggregate({
            where: { number: quote.number },
            _max: { version: true },
          });
          return db.quote.create({
            data: {
              number: quote.number,
              version: (top._max.version ?? quote.version) + 1,
              opportunityId: quote.opportunityId,
              validUntil,
              notes: quote.notes,
              createdById: user.id,
              ...totals,
              lines: { create: rows },
            },
            select: { id: true, number: true, version: true, status: true, total: true },
          });
        },
      );
    } catch (err) {
      if (attempt < 3 && isUniqueClash(err)) continue;
      throw err;
    }
  }
}

type SendDeps = Now & {
  email?: Pick<SafeAdapter<"email">, "send">;
  sms?: Pick<SafeAdapter<"sms">, "send">;
};

const SENT_TITLE = { EMAIL: "by email", SMS: "by SMS", LINK: "as a link" } as const;

/**
 * Sends a quote through the composer: by email or SMS to one of the account's contacts, or as a
 * link to copy. Each send makes a fresh link (the old one stops working) and is logged on the
 * deal's timeline. Sending the newest version closes the older ones still open.
 */
export async function sendQuote(
  user: SessionUser,
  id: string,
  raw: unknown,
  deps: SendDeps = {},
): Promise<SendResult> {
  const now = deps.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const { quote, deal } = await quoteOnEditableDeal(db, user, id);
  const input = parseInput(sendQuoteSchema, raw);
  const status = effectiveStatus(quote, now);
  if (status === "EXPIRED" || isExpired(quote.validUntil, now)) {
    throw new AppError("CONFLICT", "This quote has expired. Make a new version with a later date.");
  }
  if (status === "PENDING_APPROVAL") {
    throw new AppError("CONFLICT", "This quote is waiting for a manager's approval.");
  }
  if (!canSend(status)) {
    throw new AppError("CONFLICT", "This quote has been answered and can't be sent again.");
  }
  if (status === "DRAFT") {
    // E15-05: over the sender's limit, a quote goes to a manager before it goes out.
    const bps = manualDiscountBps(quote.lines);
    const limit = limitFor(user.role, await loadDiscountLimits(db));
    if (needsApproval(bps, limit)) {
      throw new AppError(
        "CONFLICT",
        `This quote's discount of ${percentLabel(bps)} is over your limit of ${percentLabel(limit)}. Ask for approval first.`,
      );
    }
  }
  const newer = await db.quote.findFirst({
    where: { number: quote.number, version: { gt: quote.version } },
    select: { id: true },
  });
  if (newer) throw new AppError("CONFLICT", "A newer version of this quote exists. Send that one.");

  const label = quoteLabel(quote.number, quote.version);
  const token = newQuoteToken();
  const link = `${appUrl()}/quote/${token}`;

  let contact: { id: string; name: string } | null = null;
  let body: string | null = null;
  let messageMeta: Record<string, string> = {};
  if (input.channel !== "LINK") {
    const c = await db.contact.findFirst({
      where: { id: input.contactId, accountId: deal.accountId },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    });
    if (!c) {
      throw new AppError("VALIDATION", "Pick one of this account's contacts.", {
        contactId: "Pick one of this account's contacts.",
      });
    }
    contact = { id: c.id, name: `${c.firstName} ${c.lastName}`.trim() };
    body = withLink(input.message, link);
    if (input.channel === "EMAIL") {
      if (!c.email) {
        throw new AppError("VALIDATION", "This contact has no email address.", {
          contactId: "This contact has no email address.",
        });
      }
      await refuseDoNotContact(db, "EMAIL", [c.email.toLowerCase()]);
      const email = deps.email ?? getAdapter("email", { organisationId: user.organisationId });
      const res = await email.send({
        to: c.email,
        subject: input.subject || `Quote ${label} from ${deal.account.name}`,
        text: body,
      });
      if (!res.ok) {
        throw new AppError(
          "INTERNAL",
          "The email couldn't be sent. The quote is unchanged; try again.",
        );
      }
      messageMeta = { messageId: res.data.messageId };
    } else {
      if (!c.phone) {
        throw new AppError("VALIDATION", "This contact has no phone number.", {
          contactId: "This contact has no phone number.",
        });
      }
      const digits = c.phone.replace(/\D/g, "");
      await refuseDoNotContact(db, "PHONE", [c.phone, digits, `+${digits}`]);
      const sms = deps.sms ?? getAdapter("sms", { organisationId: user.organisationId });
      const res = await sms.send(c.phone, body);
      if (!res.ok || res.data.status === "FAILED") {
        throw new AppError(
          "INTERNAL",
          "The SMS couldn't be sent. The quote is unchanged; try again.",
        );
      }
      messageMeta = { messageId: res.data.id };
    }
  }

  const next: QuoteStatus = status === "DRAFT" || status === "APPROVED" ? "SENT" : status;
  if (next !== status && !canMove(status, next)) {
    throw new AppError("CONFLICT", "This quote can't be sent from where it is.");
  }
  await withAudit(
    {
      actor: user,
      entity: "Quote",
      entityId: quote.id,
      action: "UPDATE",
      before: { status: quote.status, sentAt: quote.sentAt },
      after: { status: next, sentAt: now, channel: input.channel, contactId: contact?.id ?? null },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.quote.update({
          where: { id: quote.id },
          data: { status: next, tokenHash: hashToken(token), sentAt: now },
        });
        // Only the newest version can be answered: older ones still open are closed now.
        await tx.quote.updateMany({
          where: {
            number: quote.number,
            version: { lt: quote.version },
            status: { in: [...OPEN_TO_BUYER] },
          },
          data: { status: "EXPIRED" },
        });
        await tx.engagementEvent.create({
          data: {
            accountId: deal.accountId,
            opportunityId: deal.id,
            contactId: contact?.id ?? null,
            type:
              input.channel === "EMAIL" ? "EMAIL_OUT" : input.channel === "SMS" ? "SMS" : "NOTE",
            title: `Quote ${label} sent ${SENT_TITLE[input.channel]}${contact ? ` to ${contact.name}` : ""}`,
            body,
            occurredAt: now,
            createdById: user.id,
            meta: { quoteId: quote.id, channel: input.channel, direction: "OUT", ...messageMeta },
          },
        });
        await tx.opportunity.update({ where: { id: deal.id }, data: { lastActivityAt: now } });
        await recomputeAccountEngagementScore(tx, deal.accountId, { now });
      }),
  );
  return { status: next, link, channel: input.channel };
}

async function refuseDoNotContact(db: TenantClient, kind: "EMAIL" | "PHONE", values: string[]) {
  const blocked = await db.doNotContact.findFirst({
    where: { kind, value: { in: values } },
    select: { id: true },
  });
  if (blocked) {
    throw new AppError("VALIDATION", "Not sent: this contact is on the do-not-contact list.", {
      contactId: "This contact is on the do-not-contact list.",
    });
  }
}

/** The token is the secret and its hash is unique across the platform: it names the organisation. */
async function quoteByToken(token: string) {
  if (!looksLikeToken(token)) return null;
  return platformDb.quote.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, organisationId: true },
  });
}

const PUBLIC_INCLUDE = {
  ...QUOTE_INCLUDE,
  opportunity: {
    select: { id: true, ownerId: true, accountId: true, account: { select: { name: true } } },
  },
  organisation: { select: { name: true } },
} satisfies Prisma.QuoteInclude;

function recipients(quote: { createdById: string | null; opportunity: { ownerId: string } }) {
  return [
    ...new Set([quote.opportunity.ownerId, quote.createdById].filter((u): u is string => !!u)),
  ];
}

/**
 * The buyer opens the link: the first open marks the quote Viewed and tells the deal's owner;
 * an open quote past its date is expired here, so a late visitor sees "not available".
 */
export async function openPublicQuote(token: string, opts: Now = {}): Promise<PublicQuoteView> {
  const now = opts.now ?? new Date();
  const found = await quoteByToken(token);
  if (!found) return { state: "unavailable" };
  const db = tenantDb(found.organisationId);
  const quote = await db.quote.findUnique({ where: { id: found.id }, include: PUBLIC_INCLUDE });
  if (!quote) return { state: "unavailable" };
  const label = quoteLabel(quote.number, quote.version);

  if (OPEN_TO_BUYER.includes(quote.status) && isExpired(quote.validUntil, now)) {
    const closed = await db.quote.updateMany({
      where: { id: quote.id, status: { in: [...OPEN_TO_BUYER] } },
      data: { status: "EXPIRED" },
    });
    if (closed.count) {
      await withAudit(
        {
          actor: null,
          organisationId: found.organisationId,
          entity: "Quote",
          entityId: quote.id,
          action: "UPDATE",
          before: { status: quote.status },
          after: { status: "EXPIRED" },
        },
        async () => null,
      );
    }
    return { state: "unavailable" };
  }
  if (!["SENT", "VIEWED", "ACCEPTED", "DECLINED"].includes(quote.status)) {
    return { state: "unavailable" };
  }

  if (quote.status === "SENT") {
    // Claimed with a guarded update, so two tabs opening at once notify once.
    const claimed = await db.quote.updateMany({
      where: { id: quote.id, status: "SENT" },
      data: { status: "VIEWED", viewedAt: now },
    });
    if (claimed.count === 1) {
      await withAudit(
        {
          actor: null,
          organisationId: found.organisationId,
          entity: "Quote",
          entityId: quote.id,
          action: "UPDATE",
          before: { status: "SENT" },
          after: { status: "VIEWED", viewedAt: now },
        },
        async () => null,
      );
      const total = (await formatterFor(found.organisationId)).money(quote.total);
      const drafts: NotificationDraft[] = recipients(quote).map((userId) => ({
        userId,
        kind: "QUOTE_VIEWED",
        title: `Quote ${label} was opened`,
        body: `${quote.opportunity.account.name} opened the quote for ${total}.`,
        href: `/pipeline?open=${quote.opportunity.id}`,
      }));
      await createNotifications(found.organisationId, drafts, null);
    }
  }

  const fmt = await formatterFor(found.organisationId);
  return {
    state:
      quote.status === "ACCEPTED" ? "accepted" : quote.status === "DECLINED" ? "declined" : "open",
    label,
    sellerName: quote.organisation.name,
    accountName: quote.opportunity.account.name,
    issuedAt: (quote.sentAt ?? quote.createdAt).toISOString(),
    validUntil: quote.validUntil.toISOString(),
    notes: quote.notes ?? "",
    listTotal: quote.listTotal,
    discountTotal: quote.discountTotal,
    setupTotal: quote.setupTotal,
    total: quote.total,
    currency: fmt.currency,
    timeZone: fmt.timeZone,
    decidedByName: quote.decidedByName,
    decidedAt: quote.decidedAt?.toISOString() ?? null,
    lines: quote.lines.map(lineView),
  };
}

/**
 * The buyer accepts or declines on the public page. Accepting sets the deal's annual value and
 * products from the quote and closes the quote's older versions; both are logged on the
 * deal's timeline and told to its owner.
 */
export async function decideQuote(raw: unknown, opts: Now = {}) {
  const now = opts.now ?? new Date();
  const input = parseInput(decideQuoteSchema, raw);
  const found = await quoteByToken(input.token);
  if (!found) throw new AppError("NOT_FOUND", "This quote isn't available.");
  const db = tenantDb(found.organisationId);
  const accept = input.decision === "ACCEPT";
  const status: QuoteStatus = accept ? "ACCEPTED" : "DECLINED";

  const result = await db.$transaction(async (tx) => {
    // One answer per quote: a second click or a second tab waits here, then finds it answered.
    await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${found.id} FOR UPDATE`;
    const quote = await tx.quote.findUniqueOrThrow({
      where: { id: found.id },
      include: PUBLIC_INCLUDE,
    });
    if (!OPEN_TO_BUYER.includes(quote.status) || isExpired(quote.validUntil, now)) {
      throw new AppError("CONFLICT", "This quote can no longer be answered.");
    }
    if (!canMove(quote.status, status))
      throw new AppError("CONFLICT", "This quote can no longer be answered.");
    const label = quoteLabel(quote.number, quote.version);
    await tx.quote.update({
      where: { id: quote.id },
      data: {
        status,
        decidedAt: now,
        decidedByName: input.name,
        declineReason: accept ? null : input.reason,
        viewedAt: quote.viewedAt ?? now,
      },
    });
    let dealChange: { amount: number; productCodes: string[] } | null = null;
    if (accept) {
      dealChange = {
        amount: annualValueOf(quote.lines),
        productCodes: [...new Set(quote.lines.map((l) => l.productCode))],
      };
      await tx.opportunity.update({
        where: { id: quote.opportunity.id },
        data: { ...dealChange, lastActivityAt: now },
      });
      await tx.quote.updateMany({
        where: {
          number: quote.number,
          id: { not: quote.id },
          status: { in: [...OPEN_TO_BUYER, "DRAFT"] },
        },
        data: { status: "EXPIRED" },
      });
    }
    await tx.engagementEvent.create({
      data: {
        accountId: quote.opportunity.accountId,
        opportunityId: quote.opportunity.id,
        type: "NOTE",
        title: accept
          ? `Quote ${label} accepted by ${input.name}`
          : `Quote ${label} declined by ${input.name}`,
        body: accept ? null : input.reason,
        occurredAt: now,
        meta: { quoteId: quote.id, decision: input.decision },
      },
    });
    return { quote, label, before: quote.status, dealChange };
  });

  await withAudit(
    {
      actor: null,
      organisationId: found.organisationId,
      entity: "Quote",
      entityId: found.id,
      action: "UPDATE",
      before: { status: result.before },
      after: {
        status,
        decidedByName: input.name,
        declineReason: accept ? null : input.reason,
        ...(result.dealChange ? { deal: result.dealChange } : {}),
      },
    },
    async () => null,
  );
  if (accept) await recomputeOpportunity(db, result.quote.opportunity.id, { now });

  const account = result.quote.opportunity.account.name;
  const fmt = await formatterFor(found.organisationId);
  const drafts: NotificationDraft[] = recipients(result.quote).map((userId) => ({
    userId,
    // There is no "declined" kind; a declined quote is an insight for the deal's owner.
    kind: accept ? "QUOTE_ACCEPTED" : "INSIGHT",
    title: accept ? `Quote ${result.label} was accepted` : `Quote ${result.label} was declined`,
    body: accept
      ? `${input.name} at ${account} accepted ${fmt.money(result.quote.total)}. The deal now carries the quote's value; generate the contract next.`
      : `${input.name} at ${account} declined: ${input.reason}`,
    href: `/pipeline?open=${result.quote.opportunity.id}`,
  }));
  await createNotifications(found.organisationId, drafts, null);
  if (accept) {
    // E18-06: the customer and an invoice draft go to accounting, once.
    await pushToAccounting(found.organisationId, { kind: "quote", id: result.quote.id });
    await emitWebhookEvent(found.organisationId, "quote.accepted", {
      kind: "quote",
      id: result.quote.id,
    });
  }
  return { status, label: result.label, validUntil: fmt.day(result.quote.validUntil) };
}

// ---------- Discount approval (E15-05) ----------

/**
 * Asks for approval of a draft whose hand-given discount is over the sender's limit, with a
 * reason. The quote waits in Pending approval and every manager or admin who could approve it
 * (not the person asking) is told.
 */
export async function requestQuoteApproval(
  user: SessionUser,
  id: string,
  raw: unknown,
  opts: Now = {},
) {
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const { quote, deal } = await quoteOnEditableDeal(db, user, id);
  const { reason } = parseInput(requestApprovalSchema, raw);
  if (effectiveStatus(quote, now) !== "DRAFT" || !canMove("DRAFT", "PENDING_APPROVAL")) {
    throw new AppError("CONFLICT", "Only a draft can be sent for approval.");
  }
  const limits = await loadDiscountLimits(db);
  const bps = manualDiscountBps(quote.lines);
  if (!needsApproval(bps, limitFor(user.role, limits))) {
    throw new AppError("CONFLICT", "This discount is within your limit: send the quote.");
  }
  const label = quoteLabel(quote.number, quote.version);
  const approval = await withAudit(
    {
      actor: user,
      entity: "QuoteApproval",
      entityId: (a: { id: string }) => a.id,
      action: "CREATE",
      after: (a: Record<string, unknown>) => ({ ...a, quoteStatus: "PENDING_APPROVAL" }),
    },
    () =>
      db.$transaction(async (tx) => {
        const created = await tx.quoteApproval.create({
          data: { quoteId: quote.id, requestedById: user.id, reason, discountBps: bps },
          select: { id: true, quoteId: true, reason: true, discountBps: true, status: true },
        });
        await tx.quote.update({ where: { id: quote.id }, data: { status: "PENDING_APPROVAL" } });
        return created;
      }),
  );
  const approvers = await db.membership.findMany({
    where: { role: { in: [...APPROVER_ROLES] }, active: true, userId: { not: user.id } },
    select: { userId: true, role: true },
  });
  const drafts: NotificationDraft[] = approvers
    .filter((m) => limitFor(m.role, limits) >= bps)
    .map((m) => ({
      userId: m.userId,
      kind: "APPROVAL_REQUESTED",
      title: `Approve ${percentLabel(bps)} off quote ${label}?`,
      body: `${user.name ?? "A rep"} asks for ${percentLabel(bps)} off on ${deal.account.name}: ${reason}`,
      href: `/pipeline?open=${deal.id}`,
    }));
  await createNotifications(user.organisationId, drafts, user.id);
  // E18-06: the request also goes to the team's chat channel, when they chose that.
  await postChatAlert(user.organisationId, {
    type: "approval.requested",
    dealId: deal.id,
    quoteNumber: quote.number,
    quoteVersion: quote.version,
    discountBps: bps,
    requesterName: user.name ?? null,
    reason,
  });
  return { id: approval.id, status: "PENDING_APPROVAL" as const, discountBps: bps };
}

/**
 * A manager or admin approves or rejects (with a comment) another person's request, up to their
 * own limit. Approved, the quote can be sent; rejected, it goes back to Draft. The rep is told.
 */
export async function decideQuoteApproval(
  user: SessionUser,
  id: string,
  raw: unknown,
  opts: Now = {},
) {
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  if (!APPROVER_ROLES.includes(user.role)) {
    throw new AppError("FORBIDDEN", "Only a manager or an admin can approve a discount.");
  }
  const { decision, comment } = parseInput(decideApprovalSchema, raw);
  const quote = await db.quote.findFirst({
    where: { id: String(id) },
    include: { ...QUOTE_INCLUDE, opportunity: { select: { id: true, ownerId: true } } },
  });
  if (!quote) throw notFound();
  await visibleDeal(db, user, quote.opportunityId);
  const pending = quote.approvals[0];
  if (quote.status !== "PENDING_APPROVAL" || !pending || pending.status !== "PENDING") {
    throw new AppError("CONFLICT", "This quote is not waiting for approval.");
  }
  if (pending.requestedById === user.id || quote.createdById === user.id) {
    throw new AppError("FORBIDDEN", "You can't approve your own quote. Ask another manager.");
  }
  const limit = limitFor(user.role, await loadDiscountLimits(db));
  if (decision === "APPROVE" && pending.discountBps > limit) {
    throw new AppError(
      "FORBIDDEN",
      `${percentLabel(pending.discountBps)} is over your own limit of ${percentLabel(limit)}. Ask an admin.`,
    );
  }
  const approve = decision === "APPROVE";
  const next = approve ? "APPROVED" : "DRAFT";
  if (!canMove("PENDING_APPROVAL", next)) throw new AppError("CONFLICT", "Not allowed.");
  await withAudit(
    {
      actor: user,
      entity: "QuoteApproval",
      entityId: pending.id,
      action: "UPDATE",
      before: { status: "PENDING", quoteStatus: quote.status },
      after: {
        status: approve ? "APPROVED" : "REJECTED",
        comment: comment || null,
        quoteStatus: next,
      },
    },
    () =>
      db.$transaction(async (tx) => {
        // Claimed with a guarded update, so two managers deciding at once cannot both win.
        const claimed = await tx.quoteApproval.updateMany({
          where: { id: pending.id, status: "PENDING" },
          data: {
            status: approve ? "APPROVED" : "REJECTED",
            decidedById: user.id,
            comment: comment || null,
            decidedAt: now,
          },
        });
        if (claimed.count !== 1) throw new AppError("CONFLICT", "Someone else has just decided.");
        await tx.quote.update({ where: { id: quote.id }, data: { status: next } });
      }),
  );
  const label = quoteLabel(quote.number, quote.version);
  await createNotifications(
    user.organisationId,
    [
      {
        userId: pending.requestedById,
        kind: "INSIGHT",
        title: approve
          ? `${percentLabel(pending.discountBps)} off quote ${label} approved`
          : `${percentLabel(pending.discountBps)} off quote ${label} rejected`,
        body: approve
          ? `${user.name ?? "A manager"} approved it${comment ? `: ${comment}` : ""}. You can send the quote now.`
          : `${user.name ?? "A manager"} rejected it: ${comment}`,
        href: `/pipeline?open=${quote.opportunity.id}`,
      },
    ],
    user.id,
  );
  return { status: next };
}

/** Settings: each role's limit, as a percentage of the priced total. ADMIN only, audited. */
export async function setDiscountLimits(user: SessionUser, raw: unknown) {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const limits = parseInput(discountLimitsSchema, raw);
  const before = await loadDiscountLimits(db);
  return withAudit(
    {
      actor: user,
      entity: "DiscountLimit",
      entityId: user.organisationId,
      action: "UPDATE",
      before,
      after: limits,
    },
    () =>
      db.$transaction(async (tx) => {
        for (const [role, maxBps] of Object.entries(limits) as [Role, number][]) {
          await tx.discountLimit.upsert({
            where: { organisationId_role: { organisationId: user.organisationId, role } },
            create: { role, maxBps },
            update: { maxBps },
          });
        }
        return limits;
      }),
  );
}
