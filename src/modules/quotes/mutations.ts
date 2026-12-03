// quotes module - the checked, validated, audited writes (E15-04). Every write goes through
// tenantDb for one organisation; the public link resolves its organisation from the token hash.

import "server-only";

import { Prisma, type QuoteStatus } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { formatZMW } from "@/lib/money";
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

import { QUOTE_INCLUDE, lineView, visibleDeal } from "./queries";
import {
  OPEN_TO_BUYER,
  annualValueOf,
  canMove,
  canSend,
  effectiveStatus,
  isEditable,
  isExpired,
  quoteLabel,
  withLink,
} from "./service";
import {
  decideQuoteSchema,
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
  const data = parseInput(quoteInputSchema(now), raw);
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
  const data = parseInput(quoteInputSchema(now), raw);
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
      },
      after: {
        validUntil: data.validUntil,
        notes: data.notes || null,
        total: totals.total,
        lines: rows.map((l) => `${l.quantity} x ${l.productCode} ${l.termMonths}m`),
      },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.quoteLine.deleteMany({ where: { quoteId: quote.id } });
        return tx.quote.update({
          where: { id: quote.id },
          data: {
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
    where: { number: quote.number, status: "DRAFT" },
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
  if (!canSend(status)) {
    throw new AppError("CONFLICT", "This quote has been answered and can't be sent again.");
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
      const drafts: NotificationDraft[] = recipients(quote).map((userId) => ({
        userId,
        kind: "QUOTE_VIEWED",
        title: `Quote ${label} was opened`,
        body: `${quote.opportunity.account.name} opened the quote for ${formatZMW(quote.total)}.`,
        href: `/pipeline?open=${quote.opportunity.id}`,
      }));
      await createNotifications(found.organisationId, drafts, null);
    }
  }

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
  const drafts: NotificationDraft[] = recipients(result.quote).map((userId) => ({
    userId,
    // There is no "declined" kind; a declined quote is an insight for the deal's owner.
    kind: accept ? "QUOTE_ACCEPTED" : "INSIGHT",
    title: accept ? `Quote ${result.label} was accepted` : `Quote ${result.label} was declined`,
    body: accept
      ? `${input.name} at ${account} accepted ${formatZMW(result.quote.total)}. The deal now carries the quote's value; generate the contract next.`
      : `${input.name} at ${account} declined: ${input.reason}`,
    href: `/pipeline?open=${result.quote.opportunity.id}`,
  }));
  await createNotifications(found.organisationId, drafts, null);
  return { status, label: result.label, validUntil: formatDate(result.quote.validUntil) };
}
