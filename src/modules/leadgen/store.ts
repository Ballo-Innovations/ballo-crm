// leadgen module - the database side of the lead engine intake (E13-03), shared by ingestLead
// (src/modules/pipeline/intake/handler.ts) and the review mutations. Every read and write goes
// through the organisation's tenant client (ADR-005), so matching, merging and dedupe never
// cross organisations.

import "server-only";

import { Prisma } from "@prisma/client";

import type { TenantClient } from "@/lib/tenant-db";
import { domainMatchesWebsite, emailDomain, isFreeMail } from "@/modules/pipeline/intake/service";

import { companySearchWord, evidenceToAdd, sameCompany, type MessageRow } from "./service";
import { DEFAULT_THRESHOLD, type EvidenceInput, type IdentityInput } from "./types";

/** Leads a new message or signal can still join: being worked, or waiting for review. */
export const JOINABLE_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "SUGGESTED"] as const;

/** The organisation's threshold for a source: its LeadSource row, else 70 (spec section 4). */
export async function sourceThreshold(db: TenantClient, sourceKey: string | null): Promise<number> {
  if (!sourceKey) return DEFAULT_THRESHOLD;
  const row = await db.leadSource.findFirst({
    where: { key: sourceKey },
    select: { threshold: true },
  });
  return row?.threshold ?? DEFAULT_THRESHOLD;
}

export type AccountMatch = { id: string; ownerId: string; name: string };

/** The account whose website the email's domain belongs to (never a free-mail domain). */
async function accountByDomain(db: TenantClient, email: string | null) {
  const domain = email ? emailDomain(email) : null;
  if (!domain || isFreeMail(domain)) return null;
  const labels = domain.split(".");
  const suffixes = labels.slice(0, -1).map((_, i) => labels.slice(i).join("."));
  const candidates = await db.account.findMany({
    where: {
      OR: suffixes.map((s) => ({ website: { contains: s, mode: "insensitive" as const } })),
    },
    select: { id: true, ownerId: true, name: true, website: true },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  const hit = candidates.find((a) => domainMatchesWebsite(domain, a.website));
  return hit ? { id: hit.id, ownerId: hit.ownerId, name: hit.name } : null;
}

/** The account with the same name once case, punctuation and legal suffixes are ignored. */
async function accountByName(db: TenantClient, company: string, placeholder: string) {
  const word = companySearchWord(company);
  if (!word) return null;
  const candidates = await db.account.findMany({
    where: { name: { contains: word, mode: "insensitive" } },
    select: { id: true, ownerId: true, name: true },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  return candidates.find((a) => sameCompany(company, a.name, placeholder)) ?? null;
}

/**
 * The organisation's account this lead is about: the one the item names (if it exists here),
 * else the one whose website matches the sender's domain, else the one with the same name.
 */
export async function matchAccount(
  db: TenantClient,
  input: { accountId?: string | null; email: string | null; company: string; placeholder: string },
): Promise<AccountMatch | null> {
  if (input.accountId) {
    const named = await db.account.findFirst({
      where: { id: input.accountId },
      select: { id: true, ownerId: true, name: true },
    });
    if (named) return named;
  }
  return (
    (await accountByDomain(db, input.email)) ??
    (await accountByName(db, input.company, input.placeholder))
  );
}

/** The contract, only when it is this organisation's and on the lead's account. */
export async function matchContract(
  db: TenantClient,
  contractId: string | null | undefined,
  accountId: string | null,
): Promise<string | null> {
  if (!contractId || !accountId) return null;
  const c = await db.contract.findFirst({
    where: { id: contractId, accountId },
    select: { id: true },
  });
  return c?.id ?? null;
}

/** Where an identity already points: a contact, or an open (or suggested) lead. */
export async function findByIdentities(db: TenantClient, ids: readonly IdentityInput[]) {
  if (!ids.length) return { contact: null, lead: null };
  const rows = await db.leadIdentity.findMany({
    where: { OR: ids.map((i) => ({ kind: i.kind, value: i.value })) },
    select: {
      contact: { select: { id: true, accountId: true } },
      lead: { select: { id: true, status: true, createdAt: true } },
    },
  });
  const contact = rows.find((r) => r.contact)?.contact ?? null;
  const lead =
    rows
      .map((r) => r.lead)
      .filter((l): l is NonNullable<typeof l> => !!l)
      .filter((l) => (JOINABLE_STATUSES as readonly string[]).includes(l.status))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null;
  return { contact, lead };
}

/**
 * Links each identity to the lead. One a contact holds stays with the contact; one held by a
 * lead that is closed (converted, disqualified, rejected) moves to this lead; one held by
 * another open lead stays where it is (the look-alike check suggests a merge instead).
 */
export async function saveIdentities(
  db: TenantClient,
  leadId: string,
  ids: readonly IdentityInput[],
): Promise<void> {
  for (const id of ids) {
    const existing = await db.leadIdentity.findFirst({
      where: { kind: id.kind, value: id.value },
      select: { id: true, contactId: true, leadId: true, lead: { select: { status: true } } },
    });
    if (!existing) {
      try {
        await db.leadIdentity.create({ data: { kind: id.kind, value: id.value, leadId } });
      } catch (err) {
        // Another item with the same id was saved at the same moment: it keeps it.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
          throw err;
        }
      }
      continue;
    }
    if (existing.contactId || existing.leadId === leadId) continue;
    const open =
      existing.lead && (JOINABLE_STATUSES as readonly string[]).includes(existing.lead.status);
    if (!open) await db.leadIdentity.update({ where: { id: existing.id }, data: { leadId } });
  }
}

/** Adds evidence to a lead: a URL once, quotes capped, at most 20 rows per lead. */
export async function saveEvidence(
  db: TenantClient,
  leadId: string,
  incoming: readonly EvidenceInput[],
  now: Date,
): Promise<number> {
  if (!incoming.length) return 0;
  const existing = await db.leadEvidence.findMany({ where: { leadId }, select: { url: true } });
  const rows = evidenceToAdd(existing, incoming, now);
  if (rows.length) {
    await db.leadEvidence.createMany({ data: rows.map((r) => ({ ...r, leadId })) });
  }
  return rows.length;
}

/** Stores the conversation; a message whose provider id was stored before is skipped. */
export async function saveMessages(
  db: TenantClient,
  leadId: string,
  channel: Prisma.LeadMessageCreateManyInput["channel"],
  messages: readonly MessageRow[],
): Promise<void> {
  if (!messages.length) return;
  await db.leadMessage.createMany({
    data: messages.map((m) => ({ ...m, leadId, channel })),
    skipDuplicates: true,
  });
}
