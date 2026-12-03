import { assertOk, IntegrationError, joinUrl, pickString } from "../../service";
import type {
  AppEnvName,
  HttpClient,
  MobileMoneyCollection,
  PaymentProviderState,
  PaymentProviderStatus,
  PaymentsAdapter,
} from "../../types";

/**
 * Lipila payments (E12-10): Zambian mobile money (MTN, Airtel, Zamtel) through Lipila's HTTP
 * API. Callers never import this: they use `getAdapter('payments', { organisationId })`, which
 * returns it pointed at Lipila in live mode and at the mock-integrations service otherwise (the
 * mock speaks the same wire format, so this one class serves both).
 *
 * UNVERIFIED CONTRACT. Lipila's own documentation (docs.lipila.dev) could not be read when this
 * was written. Everything below comes from third-party clients and must be checked against
 * Lipila before the first live payment:
 *   - payrail 0.1.3, src/providers/lipila/{client,config,collection,mapper,webhook}.rs (Rust):
 *     base URLs, the two paths, `x-api-key`, `callbackUrl` as a header, the status words, whole
 *     kwacha amounts, the Standard Webhooks style callback signature;
 *   - lipila_flutter 1.0.3 (Dart): `callbackUrl` in the body, sandbox keys `lsk_`, production
 *     keys `lpk_`, the callback fields;
 *   - the lipila-mcp server listed on glama.ai: the same request fields, `narration` required.
 * Where they disagree (callbackUrl as header or body) we send both.
 */

/** Paths under LIPILA_API_URL (sandbox https://api.lipila.dev, production https://blz.lipila.io). */
export const LIPILA_PATHS = {
  collectMobileMoney: "/api/v1/collections/mobile-money",
  checkStatus: "/api/v1/collections/check-status",
} as const;

/** Sandbox keys start with this (lipila_flutter); anything else is taken to be a live key. */
export const LIPILA_SANDBOX_KEY_PREFIX = "lsk_";

export type LipilaSettings = {
  appEnv: AppEnvName;
  apiUrl?: string;
  apiKey?: string;
  /** Verifies callbacks (route handler); not used for outbound calls. */
  webhookSecret?: string;
};

export type LipilaAdapterOptions = {
  settings: LipilaSettings;
  http: HttpClient;
  timeoutMs?: number;
  /**
   * True when this talks to the mock-integrations service: no key is needed and the sandbox-key
   * rule does not apply.
   */
  mock?: boolean;
};

/** The URL and key to call, or a CONFIG error: a blank setting means "not configured". */
export function checkLipilaSettings(
  settings: LipilaSettings,
  mock = false,
): { apiUrl: string; apiKey: string } {
  if (!settings.apiUrl) throw new IntegrationError("CONFIG", "LIPILA_API_URL is not set.");
  if (mock) return { apiUrl: settings.apiUrl, apiKey: settings.apiKey ?? "mock" };
  if (!settings.apiKey) throw new IntegrationError("CONFIG", "LIPILA_API_KEY is not set.");
  if (settings.appEnv !== "prod" && !settings.apiKey.startsWith(LIPILA_SANDBOX_KEY_PREFIX)) {
    throw new IntegrationError(
      "CONFIG",
      `Only a Lipila sandbox key (${LIPILA_SANDBOX_KEY_PREFIX}...) may be used outside prod (APP_ENV=${settings.appEnv}).`,
    );
  }
  return { apiUrl: settings.apiUrl, apiKey: settings.apiKey };
}

/**
 * Lipila's status word as ours (payrail's mapper): Successful/Success are paid, Failed failed;
 * Pending, Unknown and anything new stay pending, so a word we do not know never marks a payment
 * paid or failed. A status check later settles it.
 */
export function mapLipilaStatus(raw: string | undefined): PaymentProviderStatus {
  const value = raw?.trim().toLowerCase();
  if (value === "successful" || value === "success") return "SUCCEEDED";
  if (value === "failed") return "FAILED";
  return "PENDING";
}

/** Ngwee to the whole kwacha Lipila takes (payrail refuses a fraction of a kwacha). */
export function toLipilaAmount(ngwee: number): number {
  if (!Number.isInteger(ngwee) || ngwee <= 0 || ngwee % 100 !== 0) {
    throw new IntegrationError(
      "INVALID_REQUEST",
      `Lipila takes whole kwacha; ${ngwee} ngwee is not a whole number of kwacha.`,
    );
  }
  return ngwee / 100;
}

/** Lipila's kwacha amount (a number or a numeric string) as ngwee, or undefined. */
export function fromLipilaAmount(raw: unknown): number | undefined {
  const value = typeof raw === "string" ? Number(raw) : raw;
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : undefined;
}

function record(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null) return {};
  const rec = body as Record<string, unknown>;
  const data = rec.data;
  return typeof data === "object" && data !== null ? { ...rec, ...data } : rec;
}

/** A collection response, status check or callback body as our state. */
export function parseLipilaState(body: unknown, reference: string): PaymentProviderState {
  const status = pickString(body, ["status"]);
  if (status === undefined) {
    throw new IntegrationError("INVALID_RESPONSE", "Lipila's answer has no status.");
  }
  const rec = record(body);
  const state: PaymentProviderState = {
    reference: pickString(body, ["referenceId"]) ?? reference,
    status: mapLipilaStatus(status),
  };
  // payrail: the provider's reference is externalId, then identifier.
  const providerRef = pickString(body, ["externalId", "identifier"]);
  if (providerRef) state.providerRef = providerRef;
  const amount = fromLipilaAmount(rec.amount);
  if (amount !== undefined) state.amount = amount;
  const currency = pickString(body, ["currency"]);
  if (currency) state.currency = currency;
  const message = pickString(body, ["message"]);
  if (message) state.message = message;
  return state;
}

export class LipilaPaymentsAdapter implements PaymentsAdapter {
  constructor(private readonly opts: LipilaAdapterOptions) {}

  private config() {
    return checkLipilaSettings(this.opts.settings, this.opts.mock);
  }

  async collectMobileMoney(req: MobileMoneyCollection): Promise<PaymentProviderState> {
    const { apiUrl, apiKey } = this.config();
    const headers: Record<string, string> = { "x-api-key": apiKey };
    if (req.callbackUrl) headers.callbackUrl = req.callbackUrl;
    const res = await this.opts.http({
      method: "POST",
      url: joinUrl(apiUrl, LIPILA_PATHS.collectMobileMoney),
      headers,
      body: {
        referenceId: req.reference,
        amount: toLipilaAmount(req.amount),
        narration: req.narration,
        accountNumber: req.accountNumber,
        currency: req.currency,
        ...(req.callbackUrl ? { callbackUrl: req.callbackUrl } : {}),
      },
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return parseLipilaState(res.body, req.reference);
  }

  async checkStatus(reference: string): Promise<PaymentProviderState> {
    const { apiUrl, apiKey } = this.config();
    const query = new URLSearchParams({ referenceId: reference });
    const res = await this.opts.http({
      method: "GET",
      url: `${joinUrl(apiUrl, LIPILA_PATHS.checkStatus)}?${query}`,
      headers: { "x-api-key": apiKey },
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return parseLipilaState(res.body, reference);
  }
}
