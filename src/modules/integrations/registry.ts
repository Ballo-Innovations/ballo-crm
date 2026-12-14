import { getEnv } from "@/lib/env";

import {
  BalloAdsEmailAdapter,
  BalloAdsSmsAdapter,
  BalloAdsWhatsAppAdapter,
  type BalloAdsSettings,
} from "./adapters/balloads";
import { WebhookChatAdapter } from "./adapters/chat-webhook";
import { LipilaPaymentsAdapter, type LipilaSettings } from "./adapters/lipila";
import {
  HttpTelephonyAdapter,
  MockAccountingAdapter,
  MockChatAdapter,
  MockEmailAdapter,
  MockErpAdapter,
  MockEspfAdapter,
  MockSmsAdapter,
  MockTelephonyAdapter,
  MockWhatsAppAdapter,
  type MockAdapterOptions,
} from "./adapters/mock";
import { createFetchHttpClient } from "./http";
import { prismaLogWriter } from "./log";
import { IntegrationError, toFailure } from "./service";
import {
  LOG_ADAPTER,
  LOG_DIRECTION,
  LOG_STATUS,
  type AdapterFailure,
  type AdapterMap,
  type AdapterName,
  type AdapterProvider,
  type AdapterResult,
  type HttpClient,
  type IntegrationLogWriter,
  type IntegrationMode,
  type SafeAdapter,
} from "./types";

export type RegistryConfig = {
  mode: IntegrationMode;
  /** Base URL of the mock-integrations service. */
  integrationsUrl: string;
  balloads: BalloAdsSettings;
  /** WhatsApp may run on a different BalloAds environment than SMS and email (dev: BalloAds dev). */
  balloadsWhatsApp?: BalloAdsSettings;
  /** Lipila payments (E12-10). Left out (tests of other adapters): not configured. */
  lipila?: LipilaSettings;
  /** Live calling (E14-11). Without an address, calls go to the mock in every mode. */
  telephony?: { apiUrl?: string; apiKey?: string };
  timeoutMs?: number;
};

export type RegistryDeps = {
  config: RegistryConfig;
  http: HttpClient;
  log: IntegrationLogWriter;
  now: () => number;
};

/** The adapters BalloAds serves in live mode: the message channels. */
type BalloAdsAdapterName = "sms" | "email" | "whatsapp";

function isBalloAdsAdapter(name: AdapterName): name is BalloAdsAdapterName {
  return name === "sms" || name === "email" || name === "whatsapp";
}

/**
 * Which backend serves an adapter: in live mode BalloAds for SMS, email and WhatsApp and Lipila
 * for payments (E12-10) and the organisation's incoming webhook for team chat (E18-06); the mock
 * for everything else, and for everything in mock mode.
 */
export function providerFor(
  name: AdapterName,
  mode: IntegrationMode,
  opts: { telephony?: boolean } = {},
): AdapterProvider {
  if (mode !== "live") return "mock";
  // Calls go live only where a telephony address is configured (E14-11).
  if (name === "telephony") return opts.telephony ? "telephony" : "mock";
  if (isBalloAdsAdapter(name)) return "balloads";
  if (name === "payments") return "lipila";
  // Team chat is the organisation's own incoming webhook (E18-06).
  if (name === "chat") return "webhook";
  return "mock";
}

export function configFromEnv(): RegistryConfig {
  const env = getEnv();
  return {
    mode: env.INTEGRATION_MODE,
    integrationsUrl: env.INTEGRATIONS_URL,
    balloads: {
      appEnv: env.APP_ENV,
      apiUrl: env.BALLOADS_API_URL,
      apiKey: env.BALLOADS_API_KEY,
      webhookSecret: env.BALLOADS_WEBHOOK_SECRET,
      allowLive: env.BALLOADS_ALLOW_LIVE === "true",
    },
    balloadsWhatsApp: {
      appEnv: env.APP_ENV,
      apiUrl: env.BALLOADS_WHATSAPP_API_URL ?? env.BALLOADS_API_URL,
      apiKey: env.BALLOADS_WHATSAPP_API_KEY ?? env.BALLOADS_API_KEY,
      webhookSecret: env.BALLOADS_WEBHOOK_SECRET,
      allowLive: env.BALLOADS_ALLOW_LIVE === "true",
    },
    lipila: {
      appEnv: env.APP_ENV,
      apiUrl: env.LIPILA_API_URL,
      apiKey: env.LIPILA_API_KEY,
      webhookSecret: env.LIPILA_WEBHOOK_SECRET,
    },
    telephony: { apiUrl: env.TELEPHONY_API_URL, apiKey: env.TELEPHONY_API_KEY },
  };
}

function resolveDeps(overrides: Partial<RegistryDeps>): RegistryDeps {
  return {
    config: overrides.config ?? configFromEnv(),
    http: overrides.http ?? createFetchHttpClient(),
    log: overrides.log ?? orgLog(undefined),
    now: overrides.now ?? Date.now,
  };
}

/** The database log writer for an organisation. A call with neither a writer nor one is a bug. */
function orgLog(organisationId: string | undefined): IntegrationLogWriter {
  if (!organisationId) throw new Error("getAdapter needs the organisation the call is for.");
  return prismaLogWriter(organisationId);
}

/** The raw implementation behind an adapter name (no logging, may throw). */
export function createAdapter<N extends AdapterName>(name: N, deps: RegistryDeps): AdapterMap[N] {
  const { config, http } = deps;
  const provider = providerFor(name, config.mode, { telephony: !!config.telephony?.apiUrl });
  if (provider === "telephony" && config.telephony?.apiUrl) {
    const live = new HttpTelephonyAdapter({
      apiUrl: config.telephony.apiUrl,
      apiKey: config.telephony.apiKey,
      http,
      timeoutMs: config.timeoutMs,
    });
    return live as unknown as AdapterMap[N];
  }
  if (provider === "lipila") {
    const settings = config.lipila ?? { appEnv: config.balloads.appEnv };
    const live = new LipilaPaymentsAdapter({ settings, http, timeoutMs: config.timeoutMs });
    return live as unknown as AdapterMap[N];
  }
  if (provider === "webhook") {
    const live = new WebhookChatAdapter({ http, timeoutMs: config.timeoutMs });
    return live as unknown as AdapterMap[N];
  }
  if (provider === "balloads") {
    const opts = { settings: config.balloads, http, timeoutMs: config.timeoutMs };
    const live: Pick<AdapterMap, BalloAdsAdapterName> = {
      sms: new BalloAdsSmsAdapter(opts),
      email: new BalloAdsEmailAdapter(opts),
      whatsapp: new BalloAdsWhatsAppAdapter({
        ...opts,
        settings: config.balloadsWhatsApp ?? config.balloads,
      }),
    };
    return live[name as BalloAdsAdapterName] as AdapterMap[N];
  }
  const opts: MockAdapterOptions = {
    baseUrl: config.integrationsUrl,
    http,
    timeoutMs: config.timeoutMs,
  };
  const mocks: AdapterMap = {
    sms: new MockSmsAdapter(opts),
    telephony: new MockTelephonyAdapter(opts),
    erp: new MockErpAdapter(opts),
    espf: new MockEspfAdapter(opts),
    email: new MockEmailAdapter(opts),
    whatsapp: new MockWhatsAppAdapter(opts),
    // The mock speaks Lipila's wire format, so the same adapter points at it (E12-10).
    payments: new LipilaPaymentsAdapter({
      settings: { appEnv: config.balloads.appEnv, apiUrl: config.integrationsUrl },
      http,
      timeoutMs: config.timeoutMs,
      mock: true,
    }),
    chat: new MockChatAdapter(opts),
    accounting: new MockAccountingAdapter(opts),
  };
  return mocks[name];
}

type CallContext = {
  name: AdapterName;
  provider: AdapterProvider;
  log: IntegrationLogWriter;
  now: () => number;
};

/** All but the last three digits hidden: what we keep and log of a payer's number. */
export function maskAccount(accountNumber: string): string {
  const digits = accountNumber.replace(/\D/g, "");
  return digits.length <= 3 ? "***" : `${"*".repeat(digits.length - 3)}${digits.slice(-3)}`;
}

/** A successful SMS or WhatsApp send that the provider reports as FAILED is logged as failed. */
function reportsFailure(data: unknown): boolean {
  return typeof data === "object" && data !== null && "status" in data && data.status === "FAILED";
}

/** Message id to index a log row by, so delivery receipts can find the outbound call. */
function messageIdOf(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const rec = data as Record<string, unknown>;
  const id = rec.messageId ?? rec.id;
  return typeof id === "string" ? id : undefined;
}

/**
 * Runs one adapter call: never rejects, always tries to write one IntegrationLog row (OK or
 * FAILED). A failed log write does not change the call's result; `logId` is then null.
 */
export async function invoke<R>(
  ctx: CallContext,
  op: string,
  request: Record<string, unknown>,
  fn: () => Promise<R>,
): Promise<AdapterResult<R>> {
  const started = ctx.now();
  let outcome: { ok: true; data: R } | { ok: false; error: AdapterFailure };
  try {
    outcome = { ok: true, data: await fn() };
  } catch (err) {
    outcome = { ok: false, error: toFailure(err) };
  }

  const failed = !outcome.ok || reportsFailure(outcome.data);
  const payload: Record<string, unknown> = {
    op,
    provider: ctx.provider,
    request,
    durationMs: Math.max(0, ctx.now() - started),
  };
  if (outcome.ok) {
    payload.response = outcome.data;
    if (isBalloAdsAdapter(ctx.name)) payload.messageId = messageIdOf(outcome.data);
  } else {
    payload.error = outcome.error;
  }

  let logId: string | null = null;
  try {
    logId = (
      await ctx.log({
        adapter: LOG_ADAPTER[ctx.name],
        direction: LOG_DIRECTION.out,
        status: failed ? LOG_STATUS.failed : LOG_STATUS.ok,
        payload,
      })
    ).id;
  } catch {
    // The log is best effort: losing a row must not fail the business action.
    logId = null;
  }

  return outcome.ok
    ? { ok: true, data: outcome.data, logId }
    : { ok: false, error: outcome.error, logId };
}

function wrap<N extends AdapterName>(
  name: N,
  impl: AdapterMap[N],
  provider: AdapterProvider,
  deps: Pick<RegistryDeps, "log" | "now">,
): SafeAdapter<N> {
  const ctx: CallContext = { name, provider, log: deps.log, now: deps.now };
  const base = { name, provider, impl };
  const all = {
    sms: (a: AdapterMap["sms"]) => ({
      send: (to: string, body: string) => invoke(ctx, "send", { to, body }, () => a.send(to, body)),
    }),
    telephony: (a: AdapterMap["telephony"]) => ({
      // The voicemail message is the rep's own words to a customer: the log notes only that
      // one was asked for.
      call: (to: string, from: string, opts?: Parameters<AdapterMap["telephony"]["call"]>[2]) =>
        invoke(ctx, "call", opts?.voicemail ? { to, from, voicemail: true } : { to, from }, () =>
          a.call(to, from, opts),
        ),
      status: (callId: string) => invoke(ctx, "status", { callId }, () => a.status(callId)),
    }),
    erp: (a: AdapterMap["erp"]) => ({
      pushOrder: (order: Parameters<AdapterMap["erp"]["pushOrder"]>[0]) =>
        invoke(ctx, "pushOrder", { order }, () => a.pushOrder(order)),
    }),
    espf: (a: AdapterMap["espf"]) => ({
      syncAccount: (acc: Parameters<AdapterMap["espf"]["syncAccount"]>[0]) =>
        invoke(ctx, "syncAccount", { account: acc }, () => a.syncAccount(acc)),
      pullStatus: (espfId: string) =>
        invoke(ctx, "pullStatus", { espfId }, () => a.pullStatus(espfId)),
    }),
    email: (a: AdapterMap["email"]) => ({
      send: (msg: Parameters<AdapterMap["email"]["send"]>[0]) =>
        invoke(ctx, "send", { email: msg }, () => a.send(msg)),
    }),
    whatsapp: (a: AdapterMap["whatsapp"]) => ({
      send: (msg: Parameters<AdapterMap["whatsapp"]["send"]>[0]) =>
        invoke(ctx, "send", { whatsapp: msg }, () => a.send(msg)),
    }),
    // The payer's number is logged masked: the log is for diagnosing calls, not a contact list.
    payments: (a: AdapterMap["payments"]) => ({
      collectMobileMoney: (req: Parameters<AdapterMap["payments"]["collectMobileMoney"]>[0]) =>
        invoke(
          ctx,
          "collectMobileMoney",
          { ...req, accountNumber: maskAccount(req.accountNumber) },
          () => a.collectMobileMoney(req),
        ),
      checkStatus: (reference: string) =>
        invoke(ctx, "checkStatus", { reference }, () => a.checkStatus(reference)),
    }),
    // The webhook address and the API key are secrets: the log never carries them.
    chat: (a: AdapterMap["chat"]) => ({
      send: (msg: Parameters<AdapterMap["chat"]["send"]>[0]) =>
        invoke(ctx, "send", { chat: { channel: msg.channel, text: msg.text, url: msg.url } }, () =>
          a.send(msg),
        ),
    }),
    accounting: (a: AdapterMap["accounting"]) => ({
      pushCustomer: (c: Parameters<AdapterMap["accounting"]["pushCustomer"]>[0]) =>
        invoke(ctx, "pushCustomer", { customer: { ...c, apiKey: undefined } }, () =>
          a.pushCustomer(c),
        ),
      draftInvoice: (inv: Parameters<AdapterMap["accounting"]["draftInvoice"]>[0]) =>
        invoke(ctx, "draftInvoice", { invoice: { ...inv, apiKey: undefined } }, () =>
          a.draftInvoice(inv),
        ),
    }),
  } satisfies { [K in AdapterName]: (a: AdapterMap[K]) => unknown };

  const methods = (all[name] as (a: AdapterMap[N]) => object)(impl);
  return { ...base, ...methods } as SafeAdapter<N>;
}

/** Implementation used when the registry itself cannot be configured: every call fails, logged. */
function unavailable<N extends AdapterName>(name: N, message: string): AdapterMap[N] {
  const fail = async (): Promise<never> => {
    throw new IntegrationError("CONFIG", message);
  };
  const stubs: AdapterMap = {
    sms: { send: fail },
    telephony: { call: fail, status: fail },
    erp: { pushOrder: fail },
    espf: { syncAccount: fail, pullStatus: fail },
    email: { send: fail },
    whatsapp: { send: fail },
    payments: { collectMobileMoney: fail, checkStatus: fail },
    chat: { send: fail },
    accounting: { pushCustomer: fail, draftInvoice: fail },
  };
  return stubs[name];
}

/**
 * The adapter for `name`, chosen by INTEGRATION_MODE: the mock-integrations service, or BalloAds
 * for SMS, email and WhatsApp in live mode. Every call writes an IntegrationLog row and resolves to an
 * `AdapterResult`; it never throws, also when the configuration is broken. The log row belongs
 * to `organisationId` (ADR-005). Tests pass `deps` with their own log writer instead.
 */
/**
 * WhatsApp sends name the CRM workspace, so BalloAds sends from the number the workspace
 * connected through it (Settings > WhatsApp). BalloAds ignores a workspace without one.
 */
function forWorkspace(
  adapter: AdapterMap["whatsapp"],
  workspaceId: string,
): AdapterMap["whatsapp"] {
  return { send: (msg) => adapter.send({ ...msg, workspaceId }) };
}

export function getAdapter<N extends AdapterName>(
  name: N,
  deps: Partial<RegistryDeps> & {
    organisationId?: string;
  } = {},
): SafeAdapter<N> {
  const log = deps.log ?? orgLog(deps.organisationId);
  const now = deps.now ?? Date.now;
  try {
    const resolved = resolveDeps({ ...deps, log, now });
    const provider = providerFor(name, resolved.config.mode, {
      telephony: !!resolved.config.telephony?.apiUrl,
    });
    let adapter = createAdapter(name, resolved);
    if (name === "whatsapp" && resolved.config.mode === "live" && deps.organisationId) {
      adapter = forWorkspace(
        adapter as AdapterMap["whatsapp"],
        deps.organisationId,
      ) as AdapterMap[N];
    }
    return wrap(name, adapter, provider, resolved);
  } catch (err) {
    const provider = deps.config ? providerFor(name, deps.config.mode) : "mock";
    const message = `Integrations are not configured: ${toFailure(err).message}`;
    return wrap(name, unavailable(name, message), provider, { log, now });
  }
}
