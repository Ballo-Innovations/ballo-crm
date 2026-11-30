import { IntegrationError } from "../../service";
import type { EmailAdapter, HttpClient, SmsAdapter } from "../../types";

/** BalloAds settings, from `src/lib/env.ts`. */
export type BalloAdsSettings = {
  appEnv: "local" | "dev" | "stage" | "prod";
  apiUrl?: string;
  apiKey?: string;
  webhookSecret?: string;
};

export type BalloAdsAdapterOptions = {
  settings: BalloAdsSettings;
  http: HttpClient;
  timeoutMs?: number;
};

const notYet = () =>
  new IntegrationError("CONFIG", "The BalloAds live adapter is not available yet (E9-08).");

/** Placeholder until E9-08: live mode fails every call as a logged CONFIG error. */
export class BalloAdsSmsAdapter implements SmsAdapter {
  constructor(readonly opts: BalloAdsAdapterOptions) {}
  async send(): Promise<{ id: string; status: "QUEUED" | "SENT" | "FAILED" }> {
    throw notYet();
  }
}

/** Placeholder until E9-08: live mode fails every call as a logged CONFIG error. */
export class BalloAdsEmailAdapter implements EmailAdapter {
  constructor(readonly opts: BalloAdsAdapterOptions) {}
  async send(): Promise<{ messageId: string }> {
    throw notYet();
  }
}
