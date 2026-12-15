// connectors module (E18-06) - writes: the organisation's chat and accounting settings, the chat
// alerts and the accounting push. ADMIN only for settings; every change audited. The webhook
// address and API key are sealed for their row and never logged or audited. A chat alert or an
// accounting push never throws: the user's action that caused it has already happened.

import "server-only";

import { ContractStatus, QuoteStatus } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatterFor, getOrganisationLocale } from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { appUrl } from "@/modules/contracts/links";
import { getAdapter, type RegistryDeps } from "@/modules/integrations/registry";
import { openValue, sealValue } from "@/modules/integrations/webhook-secrets/service";
import { percentLabel, quoteLabel } from "@/modules/quotes/service";

import {
  chatMessage,
  chatSkip,
  chatUrlProblem,
  contractInvoice,
  customerFor,
  last4,
  quoteInvoice,
  recordUrl,
  secretContext,
} from "./service";
import {
  accountingConnectorSchema,
  chatConnectorSchema,
  connectorKindSchema,
  type AccountingPushOutcome,
  type ChatEvent,
  type ChatPostOutcome,
  type ConnectorKind,
  type ConnectorTestResult,
} from "./types";

/** Replaceable parts, for tests. */
export type ConnectorDeps = Partial<RegistryDeps> & {
  /** The key secrets are sealed with; the environment's when left out. */
  key?: string;
  appUrl?: string;
  now?: () => number;
};

function sealKey(deps: ConnectorDeps): string {
  // The lead engine's encryption key when set, otherwise the app's own secret; never logged.
  const key = deps.key || process.env.LEADGEN_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!key) throw new AppError("CONFLICT", "Connectors can't be set up on this server yet.");
  return key;
}

function appUrlOf(deps: ConnectorDeps): string {
  return (deps.appUrl ?? appUrl()).replace(/\/+$/, "");
}

function registryDeps(deps: ConnectorDeps, organisationId: string) {
  return { config: deps.config, http: deps.http, log: deps.log, now: deps.now, organisationId };
}

const SAFE = {
  id: true,
  kind: true,
  active: true,
  channel: true,
  events: true,
  secretLast4: true,
  lastTestedAt: true,
  lastError: true,
} as const;

function find(db: TenantClient, kind: ConnectorKind) {
  return db.connector.findFirst({ where: { kind } });
}

function secretOf(
  row: { secretEnc: string | null } | null,
  organisationId: string,
  kind: ConnectorKind,
  deps: ConnectorDeps,
): string | undefined {
  if (!row?.secretEnc) return undefined;
  return openValue(row.secretEnc, sealKey(deps), secretContext(organisationId, kind)) ?? undefined;
}

async function noteOutcome(db: TenantClient, kind: ConnectorKind, error: string | null) {
  await db.connector
    .updateMany({ where: { kind }, data: { lastError: error } })
    .catch(() => undefined);
}

// ---------- settings ----------

async function saveConnector(
  user: SessionUser,
  kind: ConnectorKind,
  data: { active: boolean; channel?: string; events?: string[] },
  secret: string | undefined,
  deps: ConnectorDeps,
) {
  const db = tenantDb(user.organisationId);
  const before = await db.connector.findFirst({ where: { kind }, select: SAFE });
  const sealed = secret
    ? {
        secretEnc: sealValue(secret, sealKey(deps), secretContext(user.organisationId, kind)),
        secretLast4: last4(secret),
      }
    : {};
  return withAudit(
    {
      actor: user,
      entity: "Connector",
      entityId: (c: { id: string }) => c.id,
      action: before ? "UPDATE" : "CREATE",
      before,
      after: (c: Record<string, unknown>) => c,
    },
    () =>
      before
        ? db.connector.update({
            where: { id: before.id },
            data: { ...data, ...sealed, lastError: null },
            select: SAFE,
          })
        : db.connector.create({ data: { kind, ...data, ...sealed }, select: SAFE }),
  );
}

/** Saves where chat alerts go and which events post. A blank address keeps the saved one. */
export async function saveChatConnector(user: SessionUser, raw: unknown, deps: ConnectorDeps = {}) {
  assertCan(user, "admin.manage");
  const input = parseInput(chatConnectorSchema, raw);
  const url = input.webhookUrl || undefined;
  if (url) {
    const problem = chatUrlProblem(url);
    if (problem) throw new AppError("VALIDATION", problem, { webhookUrl: problem });
  }
  return saveConnector(
    user,
    "CHAT",
    { active: input.active, channel: input.channel, events: [...new Set(input.events)] },
    url,
    deps,
  );
}

/** Saves the accounting connector. A blank key keeps the saved one. */
export async function saveAccountingConnector(
  user: SessionUser,
  raw: unknown,
  deps: ConnectorDeps = {},
) {
  assertCan(user, "admin.manage");
  const input = parseInput(accountingConnectorSchema, raw);
  return saveConnector(
    user,
    "ACCOUNTING",
    { active: input.active },
    input.apiKey || undefined,
    deps,
  );
}

/** Disconnects: the row and its secret are deleted. References already stored on records stay. */
export async function removeConnector(user: SessionUser, raw: unknown) {
  assertCan(user, "admin.manage");
  const { kind } = parseInput(connectorKindSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.connector.findFirst({ where: { kind }, select: SAFE });
  if (!before) throw new AppError("NOT_FOUND", "That connector is not set up.");
  await withAudit(
    {
      actor: user,
      entity: "Connector",
      entityId: before.id,
      action: "DELETE",
      before,
      after: null,
    },
    () => db.connector.delete({ where: { id: before.id } }),
  );
  return { removed: true as const };
}

/**
 * Sends one harmless sample through a connector as it is saved: a test message to the channel,
 * or a test customer to accounting. The outcome is in the integration log and on the connector.
 */
export async function testConnector(
  user: SessionUser,
  raw: unknown,
  deps: ConnectorDeps = {},
): Promise<ConnectorTestResult> {
  assertCan(user, "admin.manage");
  const { kind } = parseInput(connectorKindSchema, raw);
  const db = tenantDb(user.organisationId);
  const row = await find(db, kind);
  if (!row) throw new AppError("CONFLICT", "Save the connector first, then test it.");
  const secret = secretOf(row, user.organisationId, kind, deps);
  const reg = registryDeps(deps, user.organisationId);
  const res =
    kind === "CHAT"
      ? await getAdapter("chat", reg).send({
          channel: row.channel ?? "",
          text: `A test from BalloCRM by ${user.name ?? "an admin"}. Alerts you chose will post here.`,
          url: recordUrl(appUrlOf(deps), "/settings?tab=integrations"),
          webhookUrl: secret,
        })
      : await getAdapter("accounting", reg).pushCustomer({
          externalRef: "TEST",
          name: "Test customer",
          apiKey: secret,
        });
  const error = res.ok ? null : res.error.message || "The service did not answer.";
  await db.connector.update({
    where: { id: row.id },
    data: { lastTestedAt: new Date((deps.now ?? Date.now)()), lastError: error },
  });
  return error === null ? { ok: true, logId: res.logId } : { ok: false, logId: res.logId, error };
}

// ---------- chat alerts ----------

/** What a caller knows when something happens; the rest is read here. */
export type ChatAlert =
  | { type: "deal.won"; dealId: string }
  | { type: "lead.gold"; leadId: string }
  | {
      type: "approval.requested";
      dealId: string;
      quoteNumber: number;
      quoteVersion: number;
      discountBps: number;
      requesterName: string | null;
      reason: string;
    }
  | { type: "renewal.due"; contractId: string; daysLeft: number };

async function describe(
  db: TenantClient,
  organisationId: string,
  alert: ChatAlert,
): Promise<ChatEvent | null> {
  switch (alert.type) {
    case "deal.won": {
      const deal = await db.opportunity.findFirst({
        where: { id: alert.dealId },
        select: {
          id: true,
          name: true,
          amount: true,
          account: { select: { name: true } },
          owner: { select: { name: true } },
        },
      });
      if (!deal) return null;
      const fmt = await formatterFor(organisationId);
      return {
        type: "deal.won",
        dealId: deal.id,
        dealName: deal.name,
        accountName: deal.account.name,
        amountText: fmt.money(deal.amount),
        ownerName: deal.owner?.name ?? null,
      };
    }
    case "lead.gold": {
      const lead = await db.lead.findFirst({
        where: { id: alert.leadId },
        select: { id: true, company: true, contactName: true, source: true },
      });
      if (!lead) return null;
      return {
        type: "lead.gold",
        leadId: lead.id,
        company: lead.company,
        contactName: lead.contactName || null,
        source: lead.source ? String(lead.source).toLowerCase().replace(/_/g, " ") : null,
      };
    }
    case "approval.requested": {
      const deal = await db.opportunity.findFirst({
        where: { id: alert.dealId },
        select: { id: true, account: { select: { name: true } } },
      });
      if (!deal) return null;
      return {
        type: "approval.requested",
        dealId: deal.id,
        quoteLabel: quoteLabel(alert.quoteNumber, alert.quoteVersion),
        accountName: deal.account.name,
        discountText: percentLabel(alert.discountBps),
        requesterName: alert.requesterName,
        reason: alert.reason,
      };
    }
    case "renewal.due": {
      const c = await db.contract.findFirst({
        where: { id: alert.contractId },
        select: { id: true, title: true, endDate: true, account: { select: { name: true } } },
      });
      if (!c) return null;
      const fmt = await formatterFor(organisationId);
      return {
        type: "renewal.due",
        contractId: c.id,
        title: c.title,
        accountName: c.account.name,
        daysLeft: alert.daysLeft,
        endsOn: fmt.day(c.endDate),
      };
    }
  }
}

/**
 * Posts one event to the organisation's chat channel, when it has one, it is on and the event
 * was chosen. Never throws; a failure is in the integration log and on the connector.
 */
export async function postChatAlert(
  organisationId: string,
  alert: ChatAlert,
  deps: ConnectorDeps = {},
): Promise<ChatPostOutcome> {
  try {
    const db = tenantDb(organisationId);
    const row = await find(db, "CHAT");
    const skip = chatSkip(row, alert.type);
    if (skip || !row) return { posted: false, reason: skip ?? "OFF" };
    const event = await describe(db, organisationId, alert);
    if (!event) return { posted: false, reason: "FAILED" };
    const message = chatMessage(event);
    const res = await getAdapter("chat", registryDeps(deps, organisationId)).send({
      channel: row.channel ?? "",
      text: message.text,
      url: recordUrl(appUrlOf(deps), message.path),
      webhookUrl: secretOf(row, organisationId, "CHAT", deps),
    });
    await noteOutcome(db, "CHAT", res.ok ? null : res.error.message || "The chat did not answer.");
    return res.ok ? { posted: true, logId: res.logId } : { posted: false, reason: "FAILED" };
  } catch (err) {
    process.stderr.write(
      `[connectors] ${alert.type} not posted for ${organisationId}: ${String(err)}\n`,
    );
    return { posted: false, reason: "FAILED" };
  }
}

// ---------- accounting ----------

export type AccountingRef = { kind: "contract" | "quote"; id: string };

type Loaded = {
  opportunityId: string | null;
  ready: boolean;
  account: { id: string; name: string; accountingRef: string | null };
  draft: (customerRef: string, currency: string) => ReturnType<typeof contractInvoice>;
};

async function load(db: TenantClient, ref: AccountingRef): Promise<Loaded | null> {
  const account = { select: { id: true, name: true, accountingRef: true } };
  if (ref.kind === "contract") {
    const c = await db.contract.findFirst({
      where: { id: ref.id },
      select: {
        id: true,
        title: true,
        annualValue: true,
        status: true,
        opportunityId: true,
        account,
      },
    });
    if (!c) return null;
    return {
      opportunityId: c.opportunityId,
      ready: c.status === ContractStatus.SIGNED || c.status === ContractStatus.ACTIVE,
      account: c.account,
      draft: (customerRef, currency) => contractInvoice(c, customerRef, currency),
    };
  }
  const q = await db.quote.findFirst({
    where: { id: ref.id },
    select: {
      id: true,
      number: true,
      version: true,
      total: true,
      status: true,
      opportunityId: true,
      lines: {
        orderBy: { position: "asc" },
        select: { description: true, quantity: true, total: true },
      },
      opportunity: { select: { account } },
    },
  });
  if (!q) return null;
  return {
    opportunityId: q.opportunityId,
    ready: q.status === QuoteStatus.ACCEPTED,
    account: q.opportunity.account,
    draft: (customerRef, currency) =>
      quoteInvoice(
        { id: q.id, label: quoteLabel(q.number, q.version), total: q.total, lines: q.lines },
        customerRef,
        currency,
      ),
  };
}

/** Claims the record, so two calls cannot both push; false when it was already claimed. */
async function claim(db: TenantClient, ref: AccountingRef, at: Date): Promise<boolean> {
  const args = {
    where: { id: ref.id, accountingPushedAt: null },
    data: { accountingPushedAt: at },
  };
  const res =
    ref.kind === "contract" ? await db.contract.updateMany(args) : await db.quote.updateMany(args);
  return res.count === 1;
}

async function release(db: TenantClient, ref: AccountingRef) {
  const args = { where: { id: ref.id, accountingRef: null }, data: { accountingPushedAt: null } };
  if (ref.kind === "contract") await db.contract.updateMany(args);
  else await db.quote.updateMany(args);
}

async function storeRef(db: TenantClient, ref: AccountingRef, invoiceRef: string) {
  const args = { where: { id: ref.id }, data: { accountingRef: invoiceRef } };
  if (ref.kind === "contract") await db.contract.updateMany(args);
  else await db.quote.updateMany(args);
}

/** The invoice reference the same deal already has, from its quote or its contract. */
async function dealRef(db: TenantClient, opportunityId: string | null): Promise<string | null> {
  if (!opportunityId) return null;
  const where = { opportunityId, accountingRef: { not: null } };
  const quote = await db.quote.findFirst({ where, select: { accountingRef: true } });
  if (quote?.accountingRef) return quote.accountingRef;
  const contract = await db.contract.findFirst({ where, select: { accountingRef: true } });
  return contract?.accountingRef ?? null;
}

/**
 * A contract was signed or a quote accepted: pushes the customer (once per account) and an
 * invoice draft to accounting, and stores the returned reference on the record. Once per record:
 * it is claimed first, and a failed push releases the claim so a later run may try again. A
 * contract whose deal's quote was already pushed (or the other way round) takes that invoice's
 * reference instead of a second draft for the same sale. Never throws.
 */
export async function pushToAccounting(
  organisationId: string,
  ref: AccountingRef,
  deps: ConnectorDeps = {},
): Promise<AccountingPushOutcome> {
  let db: TenantClient | null = null;
  let claimed = false;
  try {
    db = tenantDb(organisationId);
    const row = await find(db, "ACCOUNTING");
    if (!row?.active) return { pushed: false, reason: "OFF" };
    const record = await load(db, ref);
    if (!record?.ready) return { pushed: false, reason: "NOT_READY" };
    if (!(await claim(db, ref, new Date((deps.now ?? Date.now)())))) {
      return { pushed: false, reason: "ALREADY_PUSHED" };
    }
    claimed = true;
    const existing = await dealRef(db, record.opportunityId);
    if (existing) {
      await storeRef(db, ref, existing);
      return { pushed: false, reason: "SAME_DEAL", invoiceRef: existing };
    }
    const apiKey = secretOf(row, organisationId, "ACCOUNTING", deps);
    const adapter = getAdapter("accounting", registryDeps(deps, organisationId));
    let customerRef = record.account.accountingRef;
    if (!customerRef) {
      const res = await adapter.pushCustomer({ ...customerFor(record.account), apiKey });
      if (!res.ok) {
        await release(db, ref);
        await noteOutcome(db, "ACCOUNTING", res.error.message || "Accounting did not answer.");
        return { pushed: false, reason: "FAILED" };
      }
      customerRef = res.data.customerRef;
      await db.account.updateMany({
        where: { id: record.account.id },
        data: { accountingRef: customerRef },
      });
    }
    const { currency } = await getOrganisationLocale(organisationId);
    const res = await adapter.draftInvoice({ ...record.draft(customerRef, currency), apiKey });
    if (!res.ok) {
      await release(db, ref);
      await noteOutcome(db, "ACCOUNTING", res.error.message || "Accounting did not answer.");
      return { pushed: false, reason: "FAILED" };
    }
    await storeRef(db, ref, res.data.invoiceRef);
    await noteOutcome(db, "ACCOUNTING", null);
    return { pushed: true, invoiceRef: res.data.invoiceRef, customerRef };
  } catch (err) {
    if (db && claimed) await release(db, ref).catch(() => undefined);
    process.stderr.write(
      `[connectors] ${ref.kind} ${ref.id} not pushed for ${organisationId}: ${String(err)}\n`,
    );
    return { pushed: false, reason: "FAILED" };
  }
}
