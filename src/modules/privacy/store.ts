// privacy module - the database side of the do-not-contact list (E13-46), shared by ingestLead,
// the BalloAds webhook and the messages send path. Every read and write goes through the
// organisation's tenant client (ADR-005): one organisation's list never stops another's leads.

import "server-only";

import { Prisma, type IdentityKind, type LeadChannel } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { TenantClient } from "@/lib/tenant-db";
import { creditOptOut } from "@/modules/campaigns/attribution";
import { getAdapter, type RegistryDeps } from "@/modules/integrations/registry";

import {
  blockedBy,
  confirmationChannel,
  dncKeysFor,
  mentionsPerson,
  optOutKeys,
  withoutPersonalEnrichment,
  type Person,
} from "./service";
import { DNC_ORIGIN, OPT_OUT_CONFIRMATION, type DncKey } from "./types";

type Contactable = Parameters<typeof dncKeysFor>[0];

/** What an erased person's name becomes (as contacts, E8-05). */
const ERASED = "Erased";

/** The listed entry that stops this person, or null. One query, whatever the number of keys. */
export async function findSuppression(
  db: TenantClient,
  person: Contactable,
): Promise<DncKey | null> {
  const keys = dncKeysFor(person);
  if (!keys.length) return null;
  const listed = await db.doNotContact.findMany({
    where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })) },
    select: { kind: true, value: true },
  });
  return blockedBy(listed, person);
}

export type OptOutInput = {
  /** The channel the opt-out arrived on, so the confirmation goes back the same way. */
  channel: LeadChannel;
  /** Where to send the confirmation: the sender's email or phone on that channel. */
  address: string | null;
  email?: string | null;
  phone?: string | null;
  identities?: readonly { kind: IdentityKind; value: string }[];
};

export type OptOutResult = { added: number; confirmed: boolean };

/**
 * Someone replied STOP (or its Bemba or Nyanja form): their email, phone and channel ids go on
 * the list at once, audited, and they get one confirmation on the channel they wrote on. A
 * second STOP adds nothing and sends nothing, so they are never messaged again. A confirmation
 * the provider refuses is logged on the integration log and does not undo the opt-out.
 */
export async function recordOptOut(
  db: TenantClient,
  organisationId: string,
  input: OptOutInput,
  deps: Partial<RegistryDeps> = {},
): Promise<OptOutResult> {
  const keys = optOutKeys(input);
  if (!keys.length) return { added: 0, confirmed: false };
  // The campaign message that reached them last counts the opt-out (once; best effort).
  await creditOptOut(db, { email: input.email, phone: input.phone });
  const existing = await db.doNotContact.findMany({
    where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })) },
    select: { kind: true, value: true, origin: true },
  });
  const listed = new Set(existing.map((k) => `${k.kind}:${k.value}`));
  const fresh = keys.filter((k) => !listed.has(`${k.kind}:${k.value}`));
  if (!fresh.length) return { added: 0, confirmed: false };

  const added = await withAudit(
    {
      actor: null,
      organisationId,
      entity: "DoNotContact",
      entityId: "stop-reply",
      action: "CREATE",
      // The kinds only: the audit log holds no personal data.
      after: (n: number) => ({ added: n, kinds: fresh.map((k) => k.kind), origin: "STOP_REPLY" }),
    },
    async () =>
      (
        await db.doNotContact.createMany({
          data: fresh.map((k) => ({
            kind: k.kind,
            value: k.value,
            origin: DNC_ORIGIN.stopReply,
            reason: `Replied to opt out on ${input.channel}`,
          })),
          skipDuplicates: true,
        })
      ).count,
  );
  // Only the reply that first opted them out is confirmed: one confirmation, ever. (An entry an
  // admin added earlier does not count: they have not been told yet.)
  const optedOutBefore = existing.some((e) => e.origin === DNC_ORIGIN.stopReply);
  if (added === 0 || optedOutBefore) return { added, confirmed: false };
  const confirmed = await sendConfirmation(organisationId, input, deps);
  return { added, confirmed };
}

async function sendConfirmation(
  organisationId: string,
  input: OptOutInput,
  deps: Partial<RegistryDeps>,
): Promise<boolean> {
  const channel = confirmationChannel(input.channel);
  const to = input.address?.trim();
  if (!channel || !to) return false;
  const opts = { ...deps, organisationId };
  switch (channel) {
    case "sms":
      return (await getAdapter("sms", opts).send(to, OPT_OUT_CONFIRMATION)).ok;
    case "whatsapp":
      return (
        await getAdapter("whatsapp", opts).send({
          to,
          title: "Unsubscribed",
          body: OPT_OUT_CONFIRMATION,
        })
      ).ok;
    case "email":
      return (
        await getAdapter("email", opts).send({
          to,
          subject: "You have been unsubscribed",
          text: OPT_OUT_CONFIRMATION,
        })
      ).ok;
  }
}

// ---------- Export and erase of lead data (E8-05 extended) ----------

/** Whose lead data: the leads on an account, and any lead holding one of these emails or phones. */
export type LeadDataMatch = { accountId?: string | null; emails: string[]; phones: string[] };

/** The ids of the leads that hold this person's (or account's) data. */
export async function leadIdsFor(db: TenantClient, match: LeadDataMatch): Promise<string[]> {
  const emails = [...new Set(match.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const phones = [...new Set(match.phones.map((p) => p.trim()).filter(Boolean))];
  const ids =
    emails.length || phones.length
      ? await db.leadIdentity.findMany({
          where: {
            leadId: { not: null },
            OR: [
              ...(emails.length ? [{ kind: "EMAIL" as const, value: { in: emails } }] : []),
              ...(phones.length
                ? [{ kind: { in: ["PHONE" as const, "WHATSAPP" as const] }, value: { in: phones } }]
                : []),
            ],
          },
          select: { leadId: true },
        })
      : [];
  const or = [
    ...(match.accountId ? [{ accountId: match.accountId }] : []),
    ...emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } })),
    ...(phones.length ? [{ phone: { in: phones } }] : []),
    ...(ids.length ? [{ id: { in: ids.map((i) => i.leadId as string) } }] : []),
  ];
  if (!or.length) return [];
  const leads = await db.lead.findMany({ where: { OR: or }, select: { id: true } });
  return leads.map((l) => l.id);
}

/** The leads with their evidence, messages and channel ids, for a data-protection export. */
export async function exportLeadData(db: TenantClient, leadIds: string[]) {
  if (!leadIds.length) return [];
  return db.lead.findMany({
    where: { id: { in: leadIds } },
    // E17-06: with the pages they opened on the organisation's website.
    include: {
      evidence: true,
      messages: true,
      identities: true,
      webVisitors: { select: { firstSeenAt: true, lastSeenAt: true, visits: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

export type LeadErase = {
  leadsDeleted: number;
  leadsErased: number;
  messagesDeleted: number;
  evidenceDeleted: number;
};

/**
 * Erase reaches the lead engine (spec section 9): suggested and rejected leads are deleted with
 * their messages and evidence; a lead still being worked (or converted) keeps its company facts
 * but loses the person: name, email, phone, raw payload, messages, channel ids, evidence quotes
 * that name them, and the decision-maker suggestions in its enrichment.
 */
export async function eraseLeadData(
  db: TenantClient,
  leadIds: string[],
  person: Person,
): Promise<LeadErase> {
  const none = { leadsDeleted: 0, leadsErased: 0, messagesDeleted: 0, evidenceDeleted: 0 };
  if (!leadIds.length) return none;
  const leads = await db.lead.findMany({
    where: { id: { in: leadIds } },
    select: { id: true, status: true, contactName: true, enrichment: true },
  });
  const review = leads.filter((l) => l.status === "SUGGESTED" || l.status === "REJECTED");
  const kept = leads.filter((l) => !review.includes(l));
  const reviewIds = review.map((l) => l.id);
  const keptIds = kept.map((l) => l.id);
  const names = [...new Set([...person.names, ...leads.map((l) => l.contactName)])].filter(
    (n) => n && n !== ERASED,
  );
  const who = { names, emails: person.emails, phones: person.phones };

  // Called inside the caller's audited write; the tenant client is the transaction scope here.
  const tx = db;
  const reviewMessages = reviewIds.length
    ? (await tx.leadMessage.deleteMany({ where: { leadId: { in: reviewIds } } })).count
    : 0;
  const reviewEvidence = reviewIds.length
    ? (await tx.leadEvidence.deleteMany({ where: { leadId: { in: reviewIds } } })).count
    : 0;
  const deleted = reviewIds.length
    ? (await tx.lead.deleteMany({ where: { id: { in: reviewIds } } })).count
    : 0;
  if (!keptIds.length) {
    return {
      leadsDeleted: deleted,
      leadsErased: 0,
      messagesDeleted: reviewMessages,
      evidenceDeleted: reviewEvidence,
    };
  }
  const messages = (await tx.leadMessage.deleteMany({ where: { leadId: { in: keptIds } } })).count;
  const evidence = await tx.leadEvidence.findMany({
    where: { leadId: { in: keptIds } },
    select: { id: true, snippet: true, title: true },
  });
  const naming = evidence
    .filter((e) => mentionsPerson(e.snippet, who) || mentionsPerson(e.title, who))
    .map((e) => e.id);
  if (naming.length) await tx.leadEvidence.deleteMany({ where: { id: { in: naming } } });
  await tx.leadIdentity.deleteMany({ where: { leadId: { in: keptIds } } });
  // E17-06: their website visits go too (the views go with the visitor).
  await tx.webVisitor.deleteMany({ where: { leadId: { in: keptIds } } });
  for (const l of kept) {
    const enrichment = withoutPersonalEnrichment(l.enrichment);
    await tx.lead.update({
      where: { id: l.id },
      data: {
        contactName: ERASED,
        email: null,
        phone: null,
        intake: Prisma.DbNull,
        enrichment: enrichment ? (enrichment as Prisma.InputJsonObject) : Prisma.DbNull,
      },
    });
  }
  return {
    leadsDeleted: deleted,
    leadsErased: kept.length,
    messagesDeleted: reviewMessages + messages,
    evidenceDeleted: reviewEvidence + naming.length,
  };
}
