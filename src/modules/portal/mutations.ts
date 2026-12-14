// portal module - writes (E21-17). Staff make and withdraw links (role check -> zod parse ->
// withAudit). The public side has no session: the token in the address is the key, it is looked
// up by its hash across organisations, and everything after that goes through `tenantDb` for
// the one organisation the link belongs to.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { db as platformDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { invoiceState } from "@/modules/invoices/service";
import { hashToken, looksLikeToken, newQuoteToken } from "@/modules/quotes/token";

import { changedFields, greetingName, linkState, portalExpiry, portalUrl } from "./service";
import {
  createLinkSchema,
  detailsSchema,
  linkIdSchema,
  type CreatedLink,
  type PortalView,
} from "./types";

export type PortalDeps = {
  now?: Date;
  /** The token to use, for tests. */
  token?: string;
  /** The app's public address. Defaults to NEXTAUTH_URL. */
  appUrl?: string | null;
};

function publicBase(deps: PortalDeps): string | null {
  if (deps.appUrl !== undefined) return deps.appUrl;
  try {
    return getEnv().NEXTAUTH_URL ?? null;
  } catch {
    return null;
  }
}

async function editableAccount(user: SessionUser, accountId: string) {
  const account = await tenantDb(user.organisationId).account.findFirst({
    where: { id: accountId, ...accountReadFilter(user) },
    select: { id: true, name: true, ownerId: true },
  });
  if (!account) throw new AppError("NOT_FOUND", "That record isn't available.");
  if (!canEditRecord(user, account)) {
    throw new AppError("FORBIDDEN", `Only ${account.name}'s owner or a manager can do this.`);
  }
  return account;
}

/**
 * Makes a portal link for an account, optionally for one person on it. The address is returned
 * once and never stored: only the token's hash is kept. For whoever may edit the account.
 */
export async function createPortalLink(
  user: SessionUser,
  raw: unknown,
  deps: PortalDeps = {},
): Promise<CreatedLink> {
  assertCan(user, "records.edit");
  const input = parseInput(createLinkSchema, raw);
  const account = await editableAccount(user, input.accountId);
  const client = tenantDb(user.organisationId);
  let emailAtIssue: string | null = null;
  if (input.contactId) {
    const contact = await client.contact.findFirst({
      where: { id: input.contactId, accountId: account.id },
      select: { id: true, email: true },
    });
    if (!contact) {
      throw new AppError("VALIDATION", "That person is not on this record.", {
        contactId: "Pick a person from this record.",
      });
    }
    emailAtIssue = contact.email?.toLowerCase() ?? null;
  }
  const now = deps.now ?? new Date();
  const token = deps.token ?? newQuoteToken();
  const link = await withAudit(
    {
      actor: user,
      entity: "PortalLink",
      entityId: (l: { id: string }) => l.id,
      action: "CREATE",
      after: (l: { id: string; expiresAt: Date }) => ({
        accountId: account.id,
        contactId: input.contactId,
        expiresAt: l.expiresAt.toISOString(),
      }),
    },
    () =>
      client.portalLink.create({
        data: {
          accountId: account.id,
          contactId: input.contactId,
          tokenHash: hashToken(token),
          emailAtIssue,
          expiresAt: portalExpiry(now, input.days),
          createdById: user.id,
        },
        select: { id: true, expiresAt: true },
      }),
  );
  return { id: link.id, url: portalUrl(token, publicBase(deps)), expiresAt: link.expiresAt };
}

/** Withdraws a link: it stops working at once. Withdrawing twice changes nothing. */
export async function revokePortalLink(
  user: SessionUser,
  rawId: unknown,
  now: Date = new Date(),
): Promise<void> {
  assertCan(user, "records.edit");
  const id = parseInput(linkIdSchema, rawId);
  const client = tenantDb(user.organisationId);
  const link = await client.portalLink.findFirst({
    where: { id, account: accountReadFilter(user) },
    select: { id: true, accountId: true, revokedAt: true },
  });
  if (!link) throw new AppError("NOT_FOUND", "That link isn't available.");
  await editableAccount(user, link.accountId);
  if (link.revokedAt) return;
  await withAudit(
    {
      actor: user,
      entity: "PortalLink",
      entityId: link.id,
      action: "UPDATE",
      before: { revoked: false },
      after: { revoked: true },
    },
    () => client.portalLink.update({ where: { id: link.id }, data: { revokedAt: now } }),
  );
}

/** The live link a token names, or null: unknown, expired and withdrawn all read the same. */
async function liveLink(token: string, now: Date) {
  if (!looksLikeToken(token)) return null;
  const link = await platformDb.portalLink.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      organisationId: true,
      accountId: true,
      contactId: true,
      emailAtIssue: true,
      expiresAt: true,
      revokedAt: true,
    },
  });
  if (!link || linkState(link, now) !== "active") return null;
  return link;
}

/**
 * The customer's page: what the organisation holds that is theirs to see. Sent and paid
 * invoices (never drafts or void ones), paid payments, active pledges, and contracts, with a
 * link to sign where this person is a signer who has not signed. Files on the account are not
 * shown: they are the organisation's working documents.
 */
export async function openPortal(token: string, deps: PortalDeps = {}): Promise<PortalView> {
  const now = deps.now ?? new Date();
  const link = await liveLink(token, now);
  if (!link) return { state: "unavailable" };
  const client = tenantDb(link.organisationId);
  const account = await client.account.findFirst({
    where: { id: link.accountId },
    select: { name: true, organisation: { select: { name: true } } },
  });
  if (!account) return { state: "unavailable" };
  const [locale, contact, invoices, payments, pledges, contracts] = await Promise.all([
    getOrganisationLocale(link.organisationId),
    link.contactId
      ? client.contact.findFirst({
          where: { id: link.contactId, accountId: link.accountId },
          select: { firstName: true, lastName: true, email: true, phone: true },
        })
      : null,
    client.invoice.findMany({
      where: { accountId: link.accountId, status: { in: ["SENT", "PAID"] } },
      select: {
        id: true,
        number: true,
        status: true,
        issueDate: true,
        dueDate: true,
        total: true,
        amountPaid: true,
      },
      orderBy: [{ issueDate: "desc" }, { number: "desc" }],
      take: 50,
    }),
    client.customerPayment.findMany({
      where: { accountId: link.accountId, status: "PAID" },
      select: {
        id: true,
        paidAt: true,
        createdAt: true,
        purpose: true,
        amount: true,
        status: true,
        receiptNumber: true,
      },
      orderBy: [{ paidAt: "desc" }, { id: "desc" }],
      take: 50,
    }),
    client.pledge.findMany({
      where: { accountId: link.accountId, status: "ACTIVE" },
      select: { id: true, purpose: true, amount: true, frequency: true, nextDueAt: true },
      orderBy: [{ nextDueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      take: 50,
    }),
    client.contract.findMany({
      where: {
        accountId: link.accountId,
        status: { in: ["SENT", "PARTIALLY_SIGNED", "SIGNED", "ACTIVE"] },
      },
      select: {
        id: true,
        title: true,
        status: true,
        signers: {
          select: { email: true, token: true, signedAt: true, sentAt: true, expiresAt: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);
  await client.portalLink.update({ where: { id: link.id }, data: { lastSeenAt: now } });

  // The email the link was made for, not the one the person may since have typed in.
  const email = contact ? link.emailAtIssue : null;
  return {
    state: "open",
    organisationName: account.organisation.name,
    accountName: account.name,
    greeting: greetingName(contact, account.name),
    currency: locale.currency,
    timeZone: locale.timeZone,
    expiresAt: link.expiresAt,
    contact,
    invoices: invoices.map(({ status, ...i }) => ({
      ...i,
      state: invoiceState({ ...i, status }, now),
    })),
    payments: payments.map(({ paidAt, createdAt, ...p }) => ({ ...p, date: paidAt ?? createdAt })),
    pledges,
    contracts: contracts.map((c) => {
      const open = c.status === "SENT" || c.status === "PARTIALLY_SIGNED";
      // Only this person's own signing link, and only while it is theirs to use.
      const mine = open
        ? c.signers.find(
            (s) =>
              email !== null &&
              s.email.toLowerCase() === email &&
              !s.signedAt &&
              s.sentAt &&
              (!s.expiresAt || s.expiresAt > now),
          )
        : undefined;
      return {
        id: c.id,
        title: c.title,
        status: c.status,
        signPath: mine ? `/sign/${mine.token}` : null,
      };
    }),
  };
}

/**
 * The person a link is for corrects their own name, email or phone. Audited with no actor
 * (the change came through the portal), listing which fields changed, never the values.
 */
export async function updatePortalDetails(
  token: string,
  raw: unknown,
  deps: PortalDeps = {},
): Promise<{ changed: string[] }> {
  const now = deps.now ?? new Date();
  const link = await liveLink(token, now);
  if (!link) throw new AppError("NOT_FOUND", "This link is no longer available.");
  if (!link.contactId) {
    throw new AppError(
      "CONFLICT",
      "This link is not for one person, so there are no details to change.",
    );
  }
  const input = parseInput(detailsSchema, raw);
  const client = tenantDb(link.organisationId);
  const before = await client.contact.findFirst({
    where: { id: link.contactId, accountId: link.accountId },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "This link is no longer available.");
  const { id, ...was } = before;
  const changed = changedFields(was, input);
  if (!changed.length) return { changed };
  await withAudit(
    {
      actor: null,
      organisationId: link.organisationId,
      entity: "Contact",
      entityId: id,
      action: "UPDATE",
      // Only what differs is kept, so the values stay out and the link shows on the after side.
      before: {},
      after: { via: "portal", linkId: link.id, changed },
    },
    () => client.contact.update({ where: { id }, data: input, select: { id: true } }),
  );
  return { changed };
}

/** An invoice the link's account may download, or null. */
export async function portalInvoiceId(
  token: string,
  invoiceId: string,
  now: Date = new Date(),
): Promise<{ organisationId: string; invoiceId: string } | null> {
  const link = await liveLink(token, now);
  if (!link) return null;
  const invoice = await tenantDb(link.organisationId).invoice.findFirst({
    where: { id: String(invoiceId), accountId: link.accountId, status: { in: ["SENT", "PAID"] } },
    select: { id: true },
  });
  return invoice ? { organisationId: link.organisationId, invoiceId: invoice.id } : null;
}
