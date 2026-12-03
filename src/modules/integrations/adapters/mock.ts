import {
  assertOk,
  buildEmailRequest,
  buildSmsRequest,
  buildWhatsAppRequest,
  joinUrl,
  mapEspfStatus,
  parseEmailResponse,
  parseSmsResponse,
  parseWhatsAppResponse,
  pickString,
  requireString,
} from "../service";
import type {
  EmailAdapter,
  ErpAdapter,
  ErpOrder,
  EspfAccountPayload,
  EspfAccountStatus,
  EspfAdapter,
  EspfStatus,
  HttpClient,
  OutboundEmail,
  OutboundWhatsApp,
  SmsAdapter,
  SmsStatus,
  TelephonyAdapter,
  WhatsAppAdapter,
} from "../types";

/**
 * Adapters for the mock-integrations service (`INTEGRATIONS_URL`, port 4100). Endpoints are in
 * docs/02-architecture/04-integrations-adapters.md. SMS, email and WhatsApp use the BalloAds
 * wire format.
 */
export type MockAdapterOptions = { baseUrl: string; http: HttpClient; timeoutMs?: number };

abstract class MockBase {
  constructor(protected readonly opts: MockAdapterOptions) {}

  protected async post(path: string, body: unknown): Promise<unknown> {
    const res = await this.opts.http({
      method: "POST",
      url: joinUrl(this.opts.baseUrl, path),
      body,
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return res.body;
  }

  protected async get(path: string): Promise<unknown> {
    const res = await this.opts.http({
      method: "GET",
      url: joinUrl(this.opts.baseUrl, path),
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return res.body;
  }
}

export class MockSmsAdapter extends MockBase implements SmsAdapter {
  async send(to: string, body: string): Promise<{ id: string; status: SmsStatus }> {
    return parseSmsResponse(await this.post("/sms", buildSmsRequest(to, body)));
  }
}

export class MockTelephonyAdapter extends MockBase implements TelephonyAdapter {
  async call(to: string, from: string): Promise<{ callId: string; durationSeconds?: number }> {
    const body = await this.post("/telephony/call", { to, from });
    const callId = requireString(body, ["callId", "id"], "call id");
    const seconds = Number(pickString(body, ["durationSeconds"]));
    return Number.isFinite(seconds) && seconds >= 0
      ? { callId, durationSeconds: seconds }
      : { callId };
  }
}

export class MockErpAdapter extends MockBase implements ErpAdapter {
  async pushOrder(order: ErpOrder): Promise<{ erpOrderId: string }> {
    const body = await this.post("/erp/orders", order);
    return { erpOrderId: requireString(body, ["erpOrderId", "orderId", "id"], "ERP order id") };
  }
}

export class MockEspfAdapter extends MockBase implements EspfAdapter {
  async syncAccount(
    acc: EspfAccountPayload,
  ): Promise<{ espfId: string; status?: EspfAccountStatus }> {
    const body = await this.post("/espf/accounts", acc);
    const espfId = requireString(body, ["espfId", "id"], "eSPF id");
    const status = pickString(body, ["status"]);
    return status ? { espfId, status: mapEspfStatus(status) } : { espfId };
  }

  async pullStatus(espfId: string): Promise<EspfStatus> {
    const body = await this.get(`/espf/accounts/${encodeURIComponent(espfId)}`);
    return {
      espfId: pickString(body, ["espfId", "id"]) ?? espfId,
      status: mapEspfStatus(pickString(body, ["status"])),
    };
  }
}

export class MockEmailAdapter extends MockBase implements EmailAdapter {
  async send(msg: OutboundEmail): Promise<{ messageId: string }> {
    return parseEmailResponse(await this.post("/email/send", buildEmailRequest(msg)));
  }
}

export class MockWhatsAppAdapter extends MockBase implements WhatsAppAdapter {
  async send(msg: OutboundWhatsApp): Promise<{ id: string; status: SmsStatus }> {
    return parseWhatsAppResponse(await this.post("/whatsapp/send", buildWhatsAppRequest(msg)));
  }
}
