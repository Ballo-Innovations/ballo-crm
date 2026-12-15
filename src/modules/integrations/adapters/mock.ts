import {
  assertOk,
  buildEmailRequest,
  buildSmsRequest,
  buildWhatsAppRequest,
  joinUrl,
  mapEspfStatus,
  parseEmailResponse,
  parseSmsResponse,
  parseCallState,
  parseWhatsAppResponse,
  pickString,
  requireString,
} from "../service";
import type {
  AccountingAdapter,
  AccountingCustomer,
  AccountingInvoiceDraft,
  CallOptions,
  CallState,
  ChatAdapter,
  ChatMessage,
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
  async call(to: string, from: string, opts: CallOptions = {}): Promise<CallState> {
    const body = await this.post(
      "/telephony/call",
      opts.voicemail ? { to, from, voicemail: opts.voicemail } : { to, from },
    );
    return parseCallState(body);
  }

  async status(callId: string): Promise<CallState> {
    return parseCallState(await this.get(`/telephony/calls/${encodeURIComponent(callId)}`), callId);
  }
}

export type HttpTelephonyOptions = {
  apiUrl: string;
  apiKey?: string;
  http: HttpClient;
  timeoutMs?: number;
};

/**
 * Live calling (E14-11): a small HTTP contract a telephony provider, or a bridge to one, serves:
 * `POST {apiUrl}/calls { to, from, voicemail? }` places a call and answers with its id and
 * state; `GET {apiUrl}/calls/{id}` answers with its state. `Authorization: Bearer {apiKey}`.
 */
export class HttpTelephonyAdapter implements TelephonyAdapter {
  constructor(private readonly opts: HttpTelephonyOptions) {}

  private headers(): Record<string, string> | undefined {
    return this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : undefined;
  }

  async call(to: string, from: string, opts: CallOptions = {}): Promise<CallState> {
    const res = await this.opts.http({
      method: "POST",
      url: joinUrl(this.opts.apiUrl, "/calls"),
      headers: this.headers(),
      body: opts.voicemail ? { to, from, voicemail: opts.voicemail } : { to, from },
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return parseCallState(res.body);
  }

  async status(callId: string): Promise<CallState> {
    const res = await this.opts.http({
      method: "GET",
      url: joinUrl(this.opts.apiUrl, `/calls/${encodeURIComponent(callId)}`),
      headers: this.headers(),
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    return parseCallState(res.body, callId);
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

/** The mock chat: it keeps the message, never the organisation's webhook address. */
export class MockChatAdapter extends MockBase implements ChatAdapter {
  async send(msg: ChatMessage): Promise<{ messageId: string }> {
    const body = await this.post("/chat/messages", {
      channel: msg.channel,
      text: msg.text,
      url: msg.url,
    });
    return { messageId: requireString(body, ["messageId", "id"], "chat message id") };
  }
}

/** The mock accounting system: customers and invoice drafts, each idempotent on externalRef. */
export class MockAccountingAdapter extends MockBase implements AccountingAdapter {
  async pushCustomer(customer: AccountingCustomer): Promise<{ customerRef: string }> {
    const rest = { externalRef: customer.externalRef, name: customer.name, email: customer.email };
    const body = await this.post("/accounting/customers", rest);
    return { customerRef: requireString(body, ["customerRef", "id"], "customer reference") };
  }

  async draftInvoice(invoice: AccountingInvoiceDraft): Promise<{ invoiceRef: string }> {
    const body = await this.post("/accounting/invoices", { ...invoice, apiKey: undefined });
    return { invoiceRef: requireString(body, ["invoiceRef", "id"], "invoice reference") };
  }
}
