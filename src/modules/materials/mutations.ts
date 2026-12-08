// materials module - the checked, validated, audited writes (E15-09).

import "server-only";

import { randomUUID } from "node:crypto";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, assertRole, canEditRecord } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { appUrl } from "@/modules/contracts/links";
import { fileStore, type FileStore } from "@/modules/contracts/storage";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { checkFile } from "@/modules/files/service";
import { getAdapter } from "@/modules/integrations/registry";
import type { SafeAdapter } from "@/modules/integrations/types";
import { assertSectorOffered } from "@/modules/sectors/queries";

import { newLinkCode } from "./code";
import { visibleDeal } from "./queries";
import { withLink } from "./service";
import {
  MATERIAL_EDITORS,
  materialMetaSchema,
  sendMaterialSchema,
  type MaterialSendResult,
} from "./types";

const FIELDS = {
  id: true,
  title: true,
  kind: true,
  sector: true,
  productCodes: true,
  roles: true,
  size: true,
  mime: true,
} as const;

async function knownProducts(db: TenantClient, codes: string[]) {
  if (!codes.length) return;
  const found = await db.product.count({ where: { code: { in: codes } } });
  if (found !== codes.length) {
    const message = "Pick products from the list.";
    throw new AppError("VALIDATION", message, { productCodes: message });
  }
}

/** Adds an item to the library: the file is checked like any record file (E15-06). */
export async function uploadMaterial(
  user: SessionUser,
  rawMeta: unknown,
  file: { name: string; type: string; bytes: Uint8Array },
  deps: { store?: FileStore } = {},
) {
  assertRole(user, MATERIAL_EDITORS);
  const store = deps.store ?? fileStore;
  const db = tenantDb(user.organisationId);
  const meta = parseInput(materialMetaSchema, rawMeta);
  await knownProducts(db, meta.productCodes);
  if (meta.sector) await assertSectorOffered(db, meta.sector);
  const check = checkFile({ name: file.name, size: file.bytes.byteLength, type: file.type });
  if (!check.ok) throw new AppError("VALIDATION", check.reason, { file: check.reason });
  const key = `org/${user.organisationId}/materials/${randomUUID()}`;
  await store.put(key, file.bytes, check.mime);
  try {
    return await withAudit(
      {
        actor: user,
        entity: "SalesAsset",
        entityId: (a: { id: string }) => a.id,
        action: "CREATE",
        after: (a: Record<string, unknown>) => a,
      },
      () =>
        db.salesAsset.create({
          data: {
            title: meta.title,
            kind: meta.kind,
            sector: meta.sector ?? null,
            productCodes: meta.productCodes,
            roles: meta.roles,
            storageKey: key,
            size: file.bytes.byteLength,
            mime: check.mime,
            createdById: user.id,
          },
          select: FIELDS,
        }),
    );
  } catch (err) {
    await store.remove(key).catch(() => undefined);
    throw err;
  }
}

async function existing(db: TenantClient, id: string) {
  const a = await db.salesAsset.findUnique({
    where: { id: String(id) },
    select: { ...FIELDS, retiredAt: true },
  });
  if (!a) throw new AppError("NOT_FOUND", "That material isn't available.");
  return a;
}

/** Changes the title, kind, sector or products. The file stays. */
export async function updateMaterial(user: SessionUser, id: string, rawMeta: unknown) {
  assertRole(user, MATERIAL_EDITORS);
  const db = tenantDb(user.organisationId);
  const before = await existing(db, id);
  const meta = parseInput(materialMetaSchema, rawMeta);
  await knownProducts(db, meta.productCodes);
  if (meta.sector) await assertSectorOffered(db, meta.sector, { current: before.sector });
  return withAudit(
    {
      actor: user,
      entity: "SalesAsset",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (a: Record<string, unknown>) => a,
    },
    () =>
      db.salesAsset.update({
        where: { id: before.id },
        data: {
          title: meta.title,
          kind: meta.kind,
          sector: meta.sector ?? null,
          productCodes: meta.productCodes,
          roles: meta.roles,
        },
        select: FIELDS,
      }),
  );
}

/** Retires or restores an item. Retired, it is no longer offered; links already sent work. */
export async function setMaterialRetired(
  user: SessionUser,
  id: string,
  retired: boolean,
  now = new Date(),
) {
  assertRole(user, MATERIAL_EDITORS);
  const db = tenantDb(user.organisationId);
  const before = await existing(db, id);
  return withAudit(
    {
      actor: user,
      entity: "SalesAsset",
      entityId: before.id,
      action: "UPDATE",
      before: { retiredAt: before.retiredAt },
      after: { retiredAt: retired ? now : null },
    },
    () =>
      db.salesAsset.update({
        where: { id: before.id },
        data: { retiredAt: retired ? (before.retiredAt ?? now) : null },
        select: { id: true, retiredAt: true },
      }),
  );
}

/** A new link to an active item; counted as a send. */
async function issueLink(
  tx: TenantClient,
  user: SessionUser,
  assetId: string,
  on: { opportunityId?: string | null; contactId?: string | null; leadId?: string | null },
) {
  for (let attempt = 0; ; attempt++) {
    const code = newLinkCode();
    try {
      await tx.trackedLink.create({
        data: {
          code,
          targetUrl: `/m/${code}`,
          assetId,
          opportunityId: on.opportunityId ?? null,
          contactId: on.contactId ?? null,
          leadId: on.leadId ?? null,
          createdById: user.id,
        },
      });
      await tx.salesAsset.update({ where: { id: assetId }, data: { sentCount: { increment: 1 } } });
      return `${appUrl()}/m/${code}`;
    } catch (err) {
      const clash = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!clash || attempt >= 2) throw err;
    }
  }
}

async function activeAsset(db: TenantClient, id: string) {
  const a = await existing(db, id);
  if (a.retiredAt) {
    throw new AppError("CONFLICT", "This material has been retired. Pick another.");
  }
  return a;
}

type SendDeps = {
  now?: Date;
  email?: Pick<SafeAdapter<"email">, "send">;
  sms?: Pick<SafeAdapter<"sms">, "send">;
};

const SENT_TITLE = { EMAIL: "by email", SMS: "by SMS", LINK: "as a link" } as const;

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

/**
 * Sends an item from a deal by email or SMS to one of the account's contacts, or just makes a
 * link to copy. Each send is a new link, counted, noted on the deal's timeline and audited.
 */
export async function sendMaterial(
  user: SessionUser,
  assetId: string,
  opportunityId: string,
  raw: unknown,
  deps: SendDeps = {},
): Promise<MaterialSendResult> {
  assertCan(user, "records.edit");
  const now = deps.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  if (!canEditRecord(user, deal)) {
    throw new AppError("FORBIDDEN", "Only the deal's owner or a manager can send from it.");
  }
  const asset = await activeAsset(db, assetId);
  const input = parseInput(sendMaterialSchema, raw);
  let contact: { id: string; name: string; email: string | null; phone: string | null } | null =
    null;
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
    contact = {
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      email: c.email,
      phone: c.phone,
    };
    if (input.channel === "EMAIL") {
      if (!c.email) {
        throw new AppError("VALIDATION", "This contact has no email address.", {
          contactId: "This contact has no email address.",
        });
      }
      await refuseDoNotContact(db, "EMAIL", [c.email.toLowerCase()]);
    } else {
      if (!c.phone) {
        throw new AppError("VALIDATION", "This contact has no phone number.", {
          contactId: "This contact has no phone number.",
        });
      }
      const digits = c.phone.replace(/\D/g, "");
      await refuseDoNotContact(db, "PHONE", [c.phone, digits, `+${digits}`]);
    }
  }

  // The link exists before the message goes out; a failed send leaves an unused link, uncounted.
  const code = newLinkCode();
  const link = `${appUrl()}/m/${code}`;
  let body: string | null = null;
  let messageId: string | null = null;
  if (contact && input.channel === "EMAIL") {
    body = withLink(input.message, link);
    const email = deps.email ?? getAdapter("email", { organisationId: user.organisationId });
    const res = await email.send({
      to: contact.email!,
      subject: input.subject || `${asset.title} from ${deal.account.name}`,
      text: body,
    });
    if (!res.ok) throw new AppError("INTERNAL", "The email couldn't be sent. Try again.");
    messageId = res.data.messageId;
  } else if (contact && input.channel === "SMS") {
    body = withLink(input.message, link);
    const sms = deps.sms ?? getAdapter("sms", { organisationId: user.organisationId });
    const res = await sms.send(contact.phone!, body);
    if (!res.ok || res.data.status === "FAILED") {
      throw new AppError("INTERNAL", "The SMS couldn't be sent. Try again.");
    }
    messageId = res.data.id;
  }

  await withAudit(
    {
      actor: user,
      entity: "SalesAsset",
      entityId: asset.id,
      action: "UPDATE",
      after: {
        sent: input.channel,
        opportunityId: deal.id,
        contactId: contact?.id ?? null,
      },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.trackedLink.create({
          data: {
            code,
            targetUrl: `/m/${code}`,
            assetId: asset.id,
            opportunityId: deal.id,
            contactId: contact?.id ?? null,
            createdById: user.id,
          },
        });
        await tx.salesAsset.update({
          where: { id: asset.id },
          data: { sentCount: { increment: 1 } },
        });
        await tx.engagementEvent.create({
          data: {
            accountId: deal.accountId,
            opportunityId: deal.id,
            contactId: contact?.id ?? null,
            type:
              input.channel === "EMAIL" ? "EMAIL_OUT" : input.channel === "SMS" ? "SMS" : "NOTE",
            title: `${asset.title} sent ${SENT_TITLE[input.channel]}${contact ? ` to ${contact.name}` : ""}`,
            body,
            occurredAt: now,
            createdById: user.id,
            meta: {
              assetId: asset.id,
              linkCode: code,
              channel: input.channel,
              direction: "OUT",
              ...(messageId ? { messageId } : {}),
            },
          },
        });
        await tx.opportunity.update({ where: { id: deal.id }, data: { lastActivityAt: now } });
        if (input.channel !== "LINK") {
          await recomputeAccountEngagementScore(tx, deal.accountId, { now });
        }
      }),
  );
  return { link, channel: input.channel };
}

/**
 * The composer's Attach menu (a contact's SMS): a fresh link to an active item, to put in the
 * message. Counted as a send.
 */
export async function materialLinkForContact(
  user: SessionUser,
  assetId: string,
  contactId: string,
) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const asset = await activeAsset(db, assetId);
  const contact = await db.contact.findFirst({
    where: { id: String(contactId), account: accountReadFilter(user) },
    select: { id: true },
  });
  if (!contact) throw new AppError("NOT_FOUND", "That contact isn't available.");
  const link = await withAudit(
    {
      actor: user,
      entity: "SalesAsset",
      entityId: asset.id,
      action: "UPDATE",
      after: { sent: "LINK", contactId: contact.id },
    },
    () => db.$transaction((tx) => issueLink(tx, user, asset.id, { contactId: contact.id })),
  );
  return { link };
}
