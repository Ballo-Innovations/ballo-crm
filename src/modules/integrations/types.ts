// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Adapter interfaces from docs/02-architecture/04-integrations-adapters.md. Callers never use an
// implementation directly: they call `getAdapter(name)` (registry.ts), which logs every call to
// IntegrationLog and turns any failure into a typed `AdapterResult` instead of throwing.

import { z } from "zod";

import type { SectorKey } from "@/modules/sectors/types";

// ---------------------------------------------------------------------------------------------
// Interfaces (match the spec exactly)
// ---------------------------------------------------------------------------------------------

export type SmsStatus = "QUEUED" | "SENT" | "FAILED";

export interface SmsAdapter {
  send(to: string, body: string): Promise<{ id: string; status: SmsStatus }>;
}

/** How a call ended (E14-11). */
export const CALL_OUTCOMES = ["ANSWERED", "NO_ANSWER", "BUSY", "VOICEMAIL"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** `voicemail`: the saved message to leave if nobody picks up, where the provider can. */
export type CallOptions = { voicemail?: string };

/**
 * What the provider says about one call. A call that is still ringing or in progress has
 * `ended: false`; `status(callId)` is asked again until it has ended. The mock answers with a
 * call that has already ended (E9-06).
 */
export type CallState = {
  callId: string;
  durationSeconds?: number;
  outcome?: CallOutcome;
  ended?: boolean;
  startedAt?: string;
  voicemailLeft?: boolean;
};

export interface TelephonyAdapter {
  call(to: string, from: string, opts?: CallOptions): Promise<CallState>;
  status(callId: string): Promise<CallState>;
}

export interface ErpAdapter {
  pushOrder(order: ErpOrder): Promise<{ erpOrderId: string }>;
}

export interface EspfAdapter {
  /** `status`: the mock answers with the account's status in eSPF (E9-07). */
  syncAccount(acc: EspfAccountPayload): Promise<{ espfId: string; status?: EspfAccountStatus }>;
  pullStatus(espfId: string): Promise<EspfStatus>;
}

export interface EmailAdapter {
  send(msg: OutboundEmail): Promise<{ messageId: string }>;
}

/**
 * WhatsApp through BalloAds (E9-10). The rep writes plain text; BalloAds fits the title and
 * message to an approved WhatsApp template, so there is no template id here.
 */
export interface WhatsAppAdapter {
  send(msg: OutboundWhatsApp): Promise<{ id: string; status: SmsStatus }>;
}

/**
 * Collecting money for a plan (E12-10): Lipila mobile money in live mode, the mock otherwise.
 * A mobile money collection is asynchronous: `collect` only asks; the payer approves on their
 * phone, and the payment is PENDING until `checkStatus` (or a callback, which is then checked
 * with `checkStatus`) says SUCCEEDED or FAILED.
 */
export interface PaymentsAdapter {
  collectMobileMoney(req: MobileMoneyCollection): Promise<PaymentProviderState>;
  checkStatus(reference: string): Promise<PaymentProviderState>;
}

/**
 * Team chat (E18-06): one message to the channel the organisation connected. The mock answers
 * for dev and stage; live, it is the organisation's own incoming webhook.
 */
export interface ChatAdapter {
  send(msg: ChatMessage): Promise<{ messageId: string }>;
}

/**
 * Accounting (E18-06): the customer, then an invoice draft for a signed contract or an accepted
 * quote. Assumed contract: the accounting system is mocked until a provider is agreed.
 */
export interface AccountingAdapter {
  pushCustomer(customer: AccountingCustomer): Promise<{ customerRef: string }>;
  draftInvoice(invoice: AccountingInvoiceDraft): Promise<{ invoiceRef: string }>;
}

// ---------------------------------------------------------------------------------------------
// Payload types
// ---------------------------------------------------------------------------------------------

export type ErpOrderLine = {
  productCode: string;
  name: string;
  quantity: number;
  /** Integer ngwee. */
  unitPrice: number;
};

/** Order pushed to the ERP when a deal is won (E9-05). Assumed contract: the ERP is mocked. */
export type ErpOrder = {
  /** Our reference for the order: the opportunity id. */
  externalRef: string;
  accountRef: string;
  accountName: string;
  lineItems: ErpOrderLine[];
  /** Integer ngwee. */
  total: number;
};

/** One chat message: plain text with a link back to the record. */
export type ChatMessage = {
  /** The channel's name as people know it, for the log; the webhook decides where it lands. */
  channel: string;
  text: string;
  /** The record in BalloCRM. */
  url: string;
  /**
   * The organisation's incoming webhook address. A secret: the registry never logs it, and the
   * mock never receives it.
   */
  webhookUrl?: string;
};

export type AccountingCustomer = {
  /** Our reference for the customer: the account id. */
  externalRef: string;
  name: string;
  email?: string;
  /** The organisation's API key for its accounting system. A secret, never logged. */
  apiKey?: string;
};

export type AccountingInvoiceLine = {
  description: string;
  quantity: number;
  /** Integer ngwee. */
  unitPrice: number;
};

export type AccountingInvoiceDraft = {
  /** Our reference: "contract:<id>" or "quote:<id>". The same reference is never a second draft. */
  externalRef: string;
  customerRef: string;
  title: string;
  currency: string;
  lines: AccountingInvoiceLine[];
  /** Integer ngwee. */
  total: number;
  apiKey?: string;
};

/** Assumed eSPF contract (spec, "eSPF"): `{externalRef, name, sector, services[]}`. */
export type EspfAccountPayload = {
  externalRef: string;
  name: string;
  sector: SectorKey;
  services: string[];
};

export type EspfAccountStatus = "ACTIVE" | "SUSPENDED" | "UNKNOWN";

export type EspfStatus = {
  espfId: string;
  status: EspfAccountStatus;
};

/** One of `templateId`, `html` or `text` is required (BalloAds email API). */
export type OutboundEmail = {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  templateId?: string;
  variables?: Record<string, string>;
  /** With `html`: BalloAds keeps the (tokenised) HTML as an email template under this name. */
  saveAsTemplateName?: string;
};

/** One WhatsApp message: the title is the template header (BalloAds `subject`). */
export type OutboundWhatsApp = {
  to: string;
  title: string;
  body: string;
  /** The CRM workspace: BalloAds sends from the number it connected, if it has one. */
  workspaceId?: string;
};

export type PaymentProviderStatus = "PENDING" | "SUCCEEDED" | "FAILED";

/** One mobile money collection. Amounts are integer ngwee here; the adapter converts. */
export type MobileMoneyCollection = {
  /** Our reference: the provider's referenceId, unique across the platform. */
  reference: string;
  /** Integer ngwee, a whole number of kwacha (Lipila takes whole kwacha, see the adapter). */
  amount: number;
  currency: "ZMW";
  /** The payer's mobile money number, as 260XXXXXXXXX. */
  accountNumber: string;
  /** What the payer sees on their phone. */
  narration: string;
  /** Where the provider posts the outcome; optional, a status check works without it. */
  callbackUrl?: string;
};

/** What the provider says about one collection. */
export type PaymentProviderState = {
  reference: string;
  /** The provider's own id for it, when given. */
  providerRef?: string;
  status: PaymentProviderStatus;
  /** Integer ngwee, when the provider says how much; checked against ours before confirming. */
  amount?: number;
  currency?: string;
  /** The provider's words, for a failure. */
  message?: string;
};

// ---------------------------------------------------------------------------------------------
// Registry types
// ---------------------------------------------------------------------------------------------

export type AdapterMap = {
  sms: SmsAdapter;
  telephony: TelephonyAdapter;
  erp: ErpAdapter;
  espf: EspfAdapter;
  email: EmailAdapter;
  whatsapp: WhatsAppAdapter;
  payments: PaymentsAdapter;
  chat: ChatAdapter;
  accounting: AccountingAdapter;
};

export type AdapterName = keyof AdapterMap;

/**
 * The adapters the Integrations tab can test. Not payments (E12-10): a test would ask someone
 * to pay; billing itself exercises it.
 */
export const ADAPTER_NAMES = [
  "sms",
  "telephony",
  "erp",
  "espf",
  "email",
  "whatsapp",
] as const satisfies readonly AdapterName[];

/** Which backend served a call: the mock-integrations service, BalloAds or Lipila (live). */
export type AdapterProvider = "mock" | "balloads" | "lipila" | "webhook" | "telephony";

export type IntegrationMode = "mock" | "live";

export type AppEnvName = "local" | "dev" | "stage" | "prod";

export type IntegrationErrorCode =
  "CONFIG" | "TIMEOUT" | "NETWORK" | "HTTP" | "INVALID_REQUEST" | "INVALID_RESPONSE" | "UNKNOWN";

export type AdapterFailure = {
  code: IntegrationErrorCode;
  message: string;
  /** HTTP status when the provider answered with an error. */
  httpStatus?: number;
};

/**
 * What every registry call resolves to. It never rejects. `logId` is the IntegrationLog row,
 * or null when the log write itself failed (the call result is still returned).
 */
export type AdapterResult<R> =
  | { ok: true; data: R; logId: string | null }
  | { ok: false; error: AdapterFailure; logId: string | null };

type SafeMethods<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => Promise<infer R>
    ? (...args: A) => Promise<AdapterResult<R>>
    : never;
};

/** The adapter a caller gets from `getAdapter`: same methods, but logged and never throwing. */
export type SafeAdapter<N extends AdapterName> = SafeMethods<AdapterMap[N]> & {
  readonly name: N;
  readonly provider: AdapterProvider;
  /** The underlying implementation (for tests and diagnostics; do not call it directly). */
  readonly impl: AdapterMap[N];
};

// ---------------------------------------------------------------------------------------------
// IntegrationLog
// ---------------------------------------------------------------------------------------------

/** `IntegrationLog.adapter` values (schema comment: ESPF ERP SMS TELEPHONY EMAIL WHATSAPP). */
export const LOG_ADAPTER = {
  sms: "SMS",
  telephony: "TELEPHONY",
  erp: "ERP",
  espf: "ESPF",
  email: "EMAIL",
  whatsapp: "WHATSAPP",
  payments: "PAYMENT",
  chat: "CHAT",
  accounting: "ACCOUNTING",
} as const satisfies Record<AdapterName, string>;

export type LogAdapter = (typeof LOG_ADAPTER)[AdapterName];

/** Log rows written by the lead engine's web search and page fetcher (E13-07). */
export const WEB_LOG_ADAPTER = { search: "SEARCH", fetch: "WEB" } as const;
export type WebLogAdapter = (typeof WEB_LOG_ADAPTER)[keyof typeof WEB_LOG_ADAPTER];

export const LOG_DIRECTION = { out: "OUT", in: "IN" } as const;
export type LogDirection = (typeof LOG_DIRECTION)[keyof typeof LOG_DIRECTION];

/** `IntegrationLog.status`: OK, or FAILED for errors, timeouts and failed deliveries. */
export const LOG_STATUS = { ok: "OK", failed: "FAILED" } as const;
export type LogStatus = (typeof LOG_STATUS)[keyof typeof LOG_STATUS];

export type IntegrationLogEntry = {
  adapter: LogAdapter | WebLogAdapter;
  direction: LogDirection;
  status: LogStatus;
  payload: Record<string, unknown>;
};

/** Writes one IntegrationLog row. Injected so unit tests need no database. */
export type IntegrationLogWriter = (entry: IntegrationLogEntry) => Promise<{ id: string }>;

// ---------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------

export type HttpRequest = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Sent as application/x-www-form-urlencoded instead of a JSON body (OAuth token calls). */
  form?: Record<string, string>;
  timeoutMs?: number;
};

export type HttpResponse = { status: number; body: unknown };

/** Sends one JSON request. Rejects with an `IntegrationError` on timeout or network failure. */
export type HttpClient = (req: HttpRequest) => Promise<HttpResponse>;

export const DEFAULT_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------------------------
// Integrations tab, contact comms and eSPF sync (E9-04, E9-06, E9-07)
// ---------------------------------------------------------------------------------------------

/** Rows the Integrations tab shows (E9-04). */
export const LOG_TAB_LIMIT = 20;

/** How often the Integrations tab asks for new rows, in ms. */
export const LOG_POLL_MS = 3_000;

/** Our outbound line for click-to-call (fictional number; the telephony side is a mock). */
export const CALL_FROM_LINE = "+260211250000";

/** Where the admin test buttons send (fictional; the mock and BalloAds test keys deliver nowhere). */
export const TEST_TARGET = { phone: "+260970000000", email: "integrations-test@example.com" };

export const ADAPTER_LABEL: Record<AdapterName, string> = {
  sms: "SMS",
  telephony: "Telephony",
  erp: "ERP",
  espf: "eSPF",
  email: "Email",
  whatsapp: "WhatsApp",
  payments: "Payments",
  chat: "Team chat",
  accounting: "Accounting",
};

export const adapterTestSchema = z.object({
  adapter: z.enum(ADAPTER_NAMES, { error: "Pick an integration to test." }),
});

/** One SMS: 1 to 480 characters (three SMS parts). */
export const SMS_MAX = 480;

export const smsInputSchema = z.object({
  message: z
    .string({ error: "Write a message." })
    .trim()
    .min(1, { error: "Write a message." })
    .max(SMS_MAX, { error: `Keep it under ${SMS_MAX} characters.` }),
});

export type AdapterTestResult =
  | { adapter: AdapterName; ok: true; logId: string | null }
  | { adapter: AdapterName; ok: false; logId: string | null; error: string };

export type EspfSyncResult = { espfId: string; status: EspfAccountStatus; logId: string | null };
