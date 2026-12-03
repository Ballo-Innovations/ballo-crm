// integrations module - writes (E9-04 to E9-07). Each takes the signed-in user explicitly so it
// can be tested against a real database; `actions.ts` wraps them as server actions. Order per
// AGENTS.md: role check -> zod parse -> withAudit. Adapter calls go through `getAdapter`, which
// logs every call to IntegrationLog and never throws; tests inject `deps` to fake the HTTP side.

import "server-only";

import { Role, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, assertRole } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { WON_STAGE } from "@/modules/pipeline/types";
import { unfilledFieldsError } from "@/modules/templates/service";

import { getAdapter, type RegistryDeps } from "./registry";
import { buildErpOrder, buildEspfPayload, formatCallDuration } from "./service";
import {
  adapterTestSchema,
  CALL_FROM_LINE,
  smsInputSchema,
  TEST_TARGET,
  type ADAPTER_NAMES,
  type AdapterTestResult,
  type EspfSyncResult,
} from "./types";

export type IntegrationDeps = Partial<RegistryDeps>;

const failureMessage = (e: { message: string }) => e.message || "The service did not answer.";

// ---------- E9-04: test buttons ----------

/** The adapters with a test button: not payments (E12-10), a test would ask someone to pay. */
type TestableAdapter = (typeof ADAPTER_NAMES)[number];

/** Sends one harmless sample call through an adapter so an admin can see it in the log. */
async function sampleCall(
  name: TestableAdapter,
  deps: IntegrationDeps & { organisationId: string },
) {
  switch (name) {
    case "sms":
      return getAdapter("sms", deps).send(TEST_TARGET.phone, "BalloCRM test message");
    case "telephony":
      return getAdapter("telephony", deps).call(TEST_TARGET.phone, CALL_FROM_LINE);
    case "erp":
      return getAdapter("erp", deps).pushOrder({
        externalRef: "TEST-ORDER",
        accountRef: "TEST",
        accountName: "Test order",
        lineItems: [{ productCode: "TEST", name: "Test line", quantity: 1, unitPrice: 100 }],
        total: 100,
      });
    case "espf":
      return getAdapter("espf", deps).syncAccount({
        externalRef: "TEST",
        name: "Test account",
        sector: "BANKING",
        services: [],
      });
    case "email":
      return getAdapter("email", deps).send({
        to: TEST_TARGET.email,
        subject: "BalloCRM test email",
        text: "A test from Settings, Integrations.",
      });
    case "whatsapp":
      return getAdapter("whatsapp", deps).send({
        to: TEST_TARGET.phone,
        title: "BalloCRM test",
        body: "BalloCRM test message",
      });
  }
}

export async function testAdapter(
  user: SessionUser,
  raw: unknown,
  deps: IntegrationDeps = {},
): Promise<AdapterTestResult> {
  assertCan(user, "admin.manage");
  const { adapter } = parseInput(adapterTestSchema, raw);
  return withAudit<AdapterTestResult>(
    {
      actor: user,
      entity: "IntegrationLog",
      entityId: (r) => r.logId ?? "none",
      action: "CREATE",
      after: (r: AdapterTestResult) => r,
    },
    async () => {
      const res = await sampleCall(adapter, { ...deps, organisationId: user.organisationId });
      return res.ok
        ? { adapter, ok: true, logId: res.logId }
        : { adapter, ok: false, logId: res.logId, error: failureMessage(res.error) };
    },
  );
}

// ---------- E9-05: ERP push on a won deal ----------

export type ErpPushOutcome =
  | { pushed: true; erpOrderId: string; logId: string | null }
  | { pushed: false; reason: "ALREADY_PUSHED" | "NOT_WON" | "FAILED"; logId?: string | null };

/**
 * Pushes a won deal's order (account and line items) to the ERP, once. The deal is claimed by
 * setting `erpPushedAt` only where it is still empty, so two calls cannot both push. A failed push
 * is logged (by the registry) and releases the claim, so a later win may try again. Never throws:
 * the stage change that calls it must not fail because of the ERP.
 */
export async function pushWonOrder(
  db: TenantClient,
  opportunityId: string,
  deps: IntegrationDeps = {},
): Promise<ErpPushOutcome> {
  let claimed = false;
  try {
    const claim = await db.opportunity.updateMany({
      where: { id: opportunityId, stage: WON_STAGE, erpPushedAt: null },
      data: { erpPushedAt: new Date() },
    });
    if (claim.count === 0) {
      const opp = await db.opportunity.findUnique({
        where: { id: opportunityId },
        select: { stage: true },
      });
      return { pushed: false, reason: opp?.stage === WON_STAGE ? "ALREADY_PUSHED" : "NOT_WON" };
    }
    claimed = true;
    const deal = await db.opportunity.findUniqueOrThrow({
      where: { id: opportunityId },
      select: {
        id: true,
        name: true,
        amount: true,
        productCodes: true,
        account: { select: { id: true, name: true } },
      },
    });
    const catalog = await db.product.findMany({
      where: { code: { in: deal.productCodes } },
      select: { code: true, name: true, listPrice: true },
    });
    const res = await getAdapter("erp", { ...deps, organisationId: db.organisationId }).pushOrder(
      buildErpOrder(deal, catalog),
    );
    if (!res.ok) {
      await releaseClaim(db, opportunityId);
      return { pushed: false, reason: "FAILED", logId: res.logId };
    }
    await db.opportunity.update({
      where: { id: opportunityId },
      data: { erpOrderId: res.data.erpOrderId },
    });
    return { pushed: true, erpOrderId: res.data.erpOrderId, logId: res.logId };
  } catch {
    // A database problem here must not undo or fail the stage change.
    if (claimed) await releaseClaim(db, opportunityId).catch(() => undefined);
    return { pushed: false, reason: "FAILED" };
  }
}

async function releaseClaim(db: TenantClient, opportunityId: string) {
  await db.opportunity.updateMany({
    where: { id: opportunityId, erpOrderId: null },
    data: { erpPushedAt: null },
  });
}

// ---------- E9-06: click-to-call and SMS from a contact ----------

async function reachableContact(user: SessionUser, contactId: string) {
  const db = tenantDb(user.organisationId);
  const contact = await db.contact.findFirst({
    where: { id: contactId, account: accountReadFilter(user) },
    select: { id: true, accountId: true, firstName: true, lastName: true, phone: true },
  });
  if (!contact) throw new AppError("NOT_FOUND", "That contact is not available.");
  if (!contact.phone) {
    throw new AppError("VALIDATION", "Add a phone number to this contact first.");
  }
  return { ...contact, phone: contact.phone };
}

export type ContactCommsResult = { eventId: string; logId: string | null };

async function createCommsEvent(
  user: SessionUser,
  data: Omit<Prisma.EngagementEventUncheckedCreateInput, "createdById" | "occurredAt">,
  logId: string | null,
): Promise<ContactCommsResult> {
  const db = tenantDb(user.organisationId);
  const now = new Date();
  const event = await withAudit(
    {
      actor: user,
      entity: "EngagementEvent",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: (e: Record<string, unknown>) => e,
    },
    () =>
      db.$transaction(async (tx) => {
        const created = await tx.engagementEvent.create({
          data: { ...data, createdById: user.id, occurredAt: now },
        });
        await recomputeAccountEngagementScore(tx, data.accountId, { now });
        return created;
      }),
  );
  return { eventId: event.id, logId };
}

/** Rings the contact through the telephony adapter (mock) and logs the CALL with its length. */
export async function callContact(
  user: SessionUser,
  contactId: string,
  deps: IntegrationDeps = {},
): Promise<ContactCommsResult & { durationSeconds: number | null; duration: string | null }> {
  assertCan(user, "engagement.log");
  const contact = await reachableContact(user, contactId);
  const res = await getAdapter("telephony", { ...deps, organisationId: user.organisationId }).call(
    contact.phone,
    CALL_FROM_LINE,
  );
  if (!res.ok) {
    throw new AppError("INTERNAL", `The call could not be placed: ${failureMessage(res.error)}`);
  }
  const seconds = res.data.durationSeconds ?? null;
  const duration = seconds === null ? null : formatCallDuration(seconds);
  const created = await createCommsEvent(
    user,
    {
      accountId: contact.accountId,
      contactId: contact.id,
      type: "CALL",
      title: `Call with ${contact.firstName} ${contact.lastName}`,
      body: duration === null ? null : `Duration ${duration}`,
      meta: {
        callId: res.data.callId,
        durationSeconds: seconds,
        direction: "OUT",
        integrationLogId: res.logId,
      },
    },
    res.logId,
  );
  return { ...created, durationSeconds: seconds, duration };
}

/**
 * Texts the contact through the SMS adapter (BalloAds, or the mock). The SMS event keeps the
 * provider's message id in `meta.messageId`, so the delivery receipt webhook moves its
 * `meta.status` from QUEUED to SENT.
 */
export async function smsContact(
  user: SessionUser,
  contactId: string,
  raw: unknown,
  deps: IntegrationDeps = {},
): Promise<ContactCommsResult & { status: string }> {
  assertCan(user, "engagement.log");
  const { message } = parseInput(smsInputSchema, raw);
  // A template placeholder never reaches a customer: the field is named and the send held.
  const unfilled = unfilledFieldsError(message);
  if (unfilled) throw new AppError("VALIDATION", unfilled, { message: unfilled });
  const contact = await reachableContact(user, contactId);
  const res = await getAdapter("sms", { ...deps, organisationId: user.organisationId }).send(
    contact.phone,
    message,
  );
  if (!res.ok) {
    throw new AppError("INTERNAL", `The SMS was not sent: ${failureMessage(res.error)}`);
  }
  if (res.data.status === "FAILED") {
    throw new AppError("INTERNAL", "The SMS was not sent: the provider rejected it.");
  }
  const created = await createCommsEvent(
    user,
    {
      accountId: contact.accountId,
      contactId: contact.id,
      type: "SMS",
      title: `SMS to ${contact.firstName} ${contact.lastName}`,
      body: message,
      meta: {
        messageId: res.data.id,
        status: res.data.status,
        direction: "OUT",
        integrationLogId: res.logId,
      },
    },
    res.logId,
  );
  return { ...created, status: res.data.status };
}

// ---------- E9-07: eSPF sync ----------

/** Sends the account to eSPF (assumed contract, see the integrations doc). Managers and admins. */
export async function syncAccountToEspf(
  user: SessionUser,
  accountId: string,
  deps: IntegrationDeps = {},
): Promise<EspfSyncResult> {
  const db = tenantDb(user.organisationId);
  assertRole(user, [Role.ADMIN, Role.MANAGER]);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: {
      id: true,
      name: true,
      sector: true,
      subscriptions: { select: { productCode: true, active: true } },
    },
  });
  if (!account) throw new AppError("NOT_FOUND", "That account is not available.");
  const payload = buildEspfPayload(account, account.subscriptions);
  return withAudit<EspfSyncResult>(
    {
      actor: user,
      entity: "Account",
      entityId: account.id,
      action: "EXPORT",
      after: (r: EspfSyncResult) => ({ espf: r }),
    },
    async () => {
      const res = await getAdapter("espf", {
        ...deps,
        organisationId: user.organisationId,
      }).syncAccount(payload);
      if (!res.ok) {
        throw new AppError(
          "INTERNAL",
          `eSPF did not accept the account: ${failureMessage(res.error)}`,
        );
      }
      return { espfId: res.data.espfId, status: res.data.status ?? "UNKNOWN", logId: res.logId };
    },
  );
}
