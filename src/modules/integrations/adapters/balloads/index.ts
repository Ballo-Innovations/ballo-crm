import {
  assertOk,
  BALLOADS_PATHS,
  buildEmailRequest,
  buildSmsRequest,
  buildWhatsAppRequest,
  checkBalloAdsSettings,
  joinUrl,
  parseEmailResponse,
  parseSmsResponse,
  parseWhatsAppResponse,
} from "../../service";
import type {
  AppEnvName,
  EmailAdapter,
  HttpClient,
  OutboundEmail,
  OutboundWhatsApp,
  SmsAdapter,
  SmsStatus,
  WhatsAppAdapter,
} from "../../types";

/**
 * Live BalloAds adapters (E9-08, WhatsApp E9-10). Callers never import these: they use
 * `getAdapter('sms' | 'email' | 'whatsapp')`, which returns them when INTEGRATION_MODE=live.
 * Request and response shapes are the same as the mock's (`buildSmsRequest`,
 * `buildEmailRequest`, `buildWhatsAppRequest` in service.ts).
 */

/** BalloAds settings, from `src/lib/env.ts`. */
export type BalloAdsSettings = {
  appEnv: AppEnvName;
  apiUrl?: string;
  apiKey?: string;
  webhookSecret?: string;
  /** BALLOADS_ALLOW_LIVE: a live key may send outside prod. */
  allowLive?: boolean;
};

export type BalloAdsAdapterOptions = {
  settings: BalloAdsSettings;
  http: HttpClient;
  timeoutMs?: number;
};

abstract class BalloAdsBase {
  constructor(protected readonly opts: BalloAdsAdapterOptions) {}

  /** Checks the settings (test key outside prod) before every request, then posts. */
  protected async post(path: string, body: unknown): Promise<unknown> {
    const { apiUrl, apiKey } = checkBalloAdsSettings(this.opts.settings);
    const res = await this.opts.http({
      method: "POST",
      url: joinUrl(apiUrl, path),
      headers: { "x-api-key": apiKey },
      body,
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return res.body;
  }
}

export class BalloAdsSmsAdapter extends BalloAdsBase implements SmsAdapter {
  async send(to: string, body: string): Promise<{ id: string; status: SmsStatus }> {
    const request = buildSmsRequest(to, body);
    return parseSmsResponse(await this.post(BALLOADS_PATHS.sms, request));
  }
}

export class BalloAdsEmailAdapter extends BalloAdsBase implements EmailAdapter {
  async send(msg: OutboundEmail): Promise<{ messageId: string }> {
    const request = buildEmailRequest(msg);
    return parseEmailResponse(await this.post(BALLOADS_PATHS.email, request));
  }
}

export class BalloAdsWhatsAppAdapter extends BalloAdsBase implements WhatsAppAdapter {
  async send(msg: OutboundWhatsApp): Promise<{ id: string; status: SmsStatus }> {
    const request = buildWhatsAppRequest(msg);
    return parseWhatsAppResponse(await this.post(BALLOADS_PATHS.whatsapp, request));
  }
}
