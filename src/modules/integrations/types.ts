// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Adapter interfaces from docs/02-architecture/04-integrations-adapters.md. Callers never use an
// implementation directly: they call `getAdapter(name)` (registry.ts), which logs every call to
// IntegrationLog and turns any failure into a typed `AdapterResult` instead of throwing.

import type { Sector } from "@prisma/client";

// ---------------------------------------------------------------------------------------------
// Interfaces (match the spec exactly)
// ---------------------------------------------------------------------------------------------

export type SmsStatus = "QUEUED" | "SENT" | "FAILED";

export interface SmsAdapter {
  send(to: string, body: string): Promise<{ id: string; status: SmsStatus }>;
}

export interface TelephonyAdapter {
  /** `durationSeconds`: the mock returns a completed call with its length (E9-06). */
  call(to: string, from: string): Promise<{ callId: string; durationSeconds?: number }>;
}

export interface ErpAdapter {
  pushOrder(order: ErpOrder): Promise<{ erpOrderId: string }>;
}

export interface EspfAdapter {
  syncAccount(acc: EspfAccountPayload): Promise<{ espfId: string }>;
  pullStatus(espfId: string): Promise<EspfStatus>;
}

export interface EmailAdapter {
  send(msg: OutboundEmail): Promise<{ messageId: string }>;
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

/** Assumed eSPF contract (spec, "eSPF"): `{externalRef, name, sector, services[]}`. */
export type EspfAccountPayload = {
  externalRef: string;
  name: string;
  sector: Sector;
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
};

export type AdapterName = keyof AdapterMap;

export const ADAPTER_NAMES = [
  "sms",
  "telephony",
  "erp",
  "espf",
  "email",
] as const satisfies readonly AdapterName[];

/** Which backend served a call: the mock-integrations service or the live BalloAds API. */
export type AdapterProvider = "mock" | "balloads";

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

/** `IntegrationLog.adapter` values (schema comment: ESPF ERP SMS TELEPHONY EMAIL). */
export const LOG_ADAPTER = {
  sms: "SMS",
  telephony: "TELEPHONY",
  erp: "ERP",
  espf: "ESPF",
  email: "EMAIL",
} as const satisfies Record<AdapterName, string>;

export type LogAdapter = (typeof LOG_ADAPTER)[AdapterName];

export const LOG_DIRECTION = { out: "OUT", in: "IN" } as const;
export type LogDirection = (typeof LOG_DIRECTION)[keyof typeof LOG_DIRECTION];

/** `IntegrationLog.status`: OK, or FAILED for errors, timeouts and failed deliveries. */
export const LOG_STATUS = { ok: "OK", failed: "FAILED" } as const;
export type LogStatus = (typeof LOG_STATUS)[keyof typeof LOG_STATUS];

export type IntegrationLogEntry = {
  adapter: LogAdapter;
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
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
};

export type HttpResponse = { status: number; body: unknown };

/** Sends one JSON request. Rejects with an `IntegrationError` on timeout or network failure. */
export type HttpClient = (req: HttpRequest) => Promise<HttpResponse>;

export const DEFAULT_TIMEOUT_MS = 10_000;
