import { describe, expect, it } from "vitest";

import {
  assertOk,
  BALLOADS_PATHS,
  buildEmailRequest,
  buildSmsRequest,
  checkBalloAdsSettings,
  errorMessageFromBody,
  IntegrationError,
  joinUrl,
  mapEspfStatus,
  mapSmsStatus,
  parseBalloAdsWebhook,
  parseEmailResponse,
  parseSmsResponse,
  pickString,
  replySenderMatch,
  replyTitle,
  requireString,
  signWebhookBody,
  toFailure,
  verifyWebhookSignature,
} from "./service";

describe("toFailure", () => {
  it("keeps an IntegrationError's code and HTTP status", () => {
    expect(toFailure(new IntegrationError("HTTP", "Invalid API key.", 401))).toEqual({
      code: "HTTP",
      message: "Invalid API key.",
      httpStatus: 401,
    });
    expect(toFailure(new IntegrationError("TIMEOUT", "slow"))).toEqual({
      code: "TIMEOUT",
      message: "slow",
    });
  });

  it("maps anything else to UNKNOWN", () => {
    expect(toFailure(new Error("boom"))).toEqual({ code: "UNKNOWN", message: "boom" });
    expect(toFailure(new Error(""))).toEqual({ code: "UNKNOWN", message: "Error" });
    expect(toFailure("nope")).toEqual({ code: "UNKNOWN", message: "nope" });
  });
});

describe("pickString / requireString", () => {
  it("reads the first present key, also under data", () => {
    expect(pickString({ id: "a" }, ["messageId", "id"])).toBe("a");
    expect(pickString({ data: { messageId: "b" } }, ["messageId"])).toBe("b");
    expect(pickString({ id: 7 }, ["id"])).toBe("7");
    expect(pickString({ id: " " }, ["id"])).toBeUndefined();
    expect(pickString(null, ["id"])).toBeUndefined();
    expect(pickString([1], ["id"])).toBeUndefined();
  });

  it("requireString throws INVALID_RESPONSE when missing", () => {
    expect(requireString({ id: "x" }, ["id"], "id")).toBe("x");
    expect(() => requireString({}, ["id"], "message id")).toThrow(
      expect.objectContaining({ code: "INVALID_RESPONSE", message: "Response has no message id." }),
    );
  });
});

describe("status mapping", () => {
  it("maps SMS status words, defaulting to QUEUED", () => {
    expect(mapSmsStatus("delivered")).toBe("SENT");
    expect(mapSmsStatus("Sent")).toBe("SENT");
    expect(mapSmsStatus("rejected")).toBe("FAILED");
    expect(mapSmsStatus("accepted")).toBe("QUEUED");
    expect(mapSmsStatus("whatever")).toBe("QUEUED");
    expect(mapSmsStatus(undefined)).toBe("QUEUED");
  });

  it("maps eSPF status, unknown otherwise", () => {
    expect(mapEspfStatus("active")).toBe("ACTIVE");
    expect(mapEspfStatus("SUSPENDED")).toBe("SUSPENDED");
    expect(mapEspfStatus("pending")).toBe("UNKNOWN");
    expect(mapEspfStatus(undefined)).toBe("UNKNOWN");
  });
});

describe("HTTP errors", () => {
  it("reads the provider message (BalloAds 401 and 400 problem JSON)", () => {
    expect(errorMessageFromBody({ error: "Invalid API key." }, 401)).toBe("Invalid API key.");
    expect(
      errorMessageFromBody(
        { title: "Bad Request", detail: "At least one recipient is required." },
        400,
      ),
    ).toBe("At least one recipient is required.");
    expect(errorMessageFromBody(null, 503)).toBe("HTTP 503");
  });

  it("assertOk passes 2xx and throws HTTP otherwise", () => {
    expect(() => assertOk({ status: 204, body: null })).not.toThrow();
    expect(() => assertOk({ status: 401, body: { error: "Invalid API key." } })).toThrow(
      expect.objectContaining({ code: "HTTP", httpStatus: 401, message: "Invalid API key." }),
    );
    expect(() => assertOk({ status: 302, body: null })).toThrow(
      expect.objectContaining({ code: "HTTP" }),
    );
  });
});

describe("wire format shared by the mock and BalloAds", () => {
  it("builds the SMS request", () => {
    expect(buildSmsRequest(" 0971234567 ", "Hi")).toEqual({
      message: "Hi",
      recipients: ["260971234567"],
    });
    expect(buildSmsRequest("+260 97 123 4567", "Hi").recipients).toEqual(["260971234567"]);
    expect(buildSmsRequest("974549983", "Hi").recipients).toEqual(["260974549983"]);
    expect(buildSmsRequest("0971234567", "Book https://example.com/x")).toEqual({
      message: "Book https://example.com/x",
      recipients: ["260971234567"],
      shortenLinks: true,
    });
    expect(() => buildSmsRequest("", "Hi")).toThrow(
      expect.objectContaining({ code: "INVALID_REQUEST" }),
    );
    expect(() => buildSmsRequest("097", " ")).toThrow(
      expect.objectContaining({ code: "INVALID_REQUEST" }),
    );
  });

  it("builds the email request with exactly one body field", () => {
    const base = { to: "a@b.zm", subject: "S" };
    expect(
      buildEmailRequest({ ...base, templateId: "t1", html: "<p/>", variables: { name: "Ruth" } }),
    ).toEqual({
      recipients: ["a@b.zm"],
      subject: "S",
      templateId: "t1",
      variables: { name: "Ruth" },
    });
    expect(buildEmailRequest({ ...base, html: "<p/>", text: "t", variables: {} })).toEqual({
      recipients: ["a@b.zm"],
      subject: "S",
      htmlBody: "<p/>",
    });
    const plain = buildEmailRequest({ ...base, text: "plain" });
    expect(plain).toEqual({
      recipients: ["a@b.zm"],
      subject: "S",
      htmlBody: expect.stringContaining("plain"),
    });
    expect(() => buildEmailRequest(base)).toThrow(
      expect.objectContaining({ code: "INVALID_REQUEST" }),
    );
    expect(() => buildEmailRequest({ ...base, to: " ", text: "x" })).toThrow(
      expect.objectContaining({ code: "INVALID_REQUEST" }),
    );
  });

  it("parses SMS and email responses", () => {
    expect(parseSmsResponse({ data: { id: "m1", status: "queued" } })).toEqual({
      id: "m1",
      status: "QUEUED",
    });
    expect(parseSmsResponse({ messageId: "m2" })).toEqual({ id: "m2", status: "QUEUED" });
    expect(() => parseSmsResponse({})).toThrow(
      expect.objectContaining({ code: "INVALID_RESPONSE" }),
    );
    expect(parseEmailResponse({ id: "e1" })).toEqual({ messageId: "e1" });
    expect(() => parseEmailResponse(null)).toThrow(
      expect.objectContaining({ code: "INVALID_RESPONSE" }),
    );
  });
});

describe("joinUrl", () => {
  it("joins with exactly one slash", () => {
    expect(joinUrl("http://h:4100/", "/sms")).toBe("http://h:4100/sms");
    expect(joinUrl("http://h", "v1/x")).toBe("http://h/v1/x");
  });
});

// E9-08

describe("checkBalloAdsSettings", () => {
  const ok = { apiUrl: " https://app-api-dev.balloads.com ", apiKey: "ba_test_1" };

  it("returns the trimmed URL and key for a test key outside prod", () => {
    expect(checkBalloAdsSettings({ appEnv: "dev", ...ok })).toEqual({
      apiUrl: "https://app-api-dev.balloads.com",
      apiKey: "ba_test_1",
    });
  });

  it("refuses a live key outside prod and allows it on prod", () => {
    for (const appEnv of ["local", "dev", "stage"] as const) {
      expect(() => checkBalloAdsSettings({ appEnv, ...ok, apiKey: "ba_live_1" })).toThrow(
        expect.objectContaining({ code: "CONFIG" }),
      );
    }
    expect(checkBalloAdsSettings({ appEnv: "prod", ...ok, apiKey: "ba_live_1" }).apiKey).toBe(
      "ba_live_1",
    );
  });

  it("requires the URL and the key", () => {
    expect(() => checkBalloAdsSettings({ appEnv: "dev", apiKey: "ba_test_1" })).toThrow(
      expect.objectContaining({ code: "CONFIG", message: "BALLOADS_API_URL is not set." }),
    );
    expect(() =>
      checkBalloAdsSettings({ appEnv: "prod", apiUrl: "https://x", apiKey: " " }),
    ).toThrow(expect.objectContaining({ code: "CONFIG", message: "BALLOADS_API_KEY is not set." }));
  });

  it("uses the documented endpoints", () => {
    expect(BALLOADS_PATHS).toEqual({
      sms: "/v1/messaging/sms/send",
      email: "/v1/messaging/email/send",
      whatsapp: "/v1/messaging/whatsapp/send", // E9-10
    });
  });
});

describe("verifyWebhookSignature", () => {
  const body = '{"type":"delivery"}';
  const sig = signWebhookBody(body, "s3cret");

  it("accepts the HMAC-SHA256 hex, with or without the sha256= prefix", () => {
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(body, sig, "s3cret")).toBe(true);
    expect(verifyWebhookSignature(body, `sha256=${sig.toUpperCase()}`, "s3cret")).toBe(true);
  });

  it("rejects a missing, malformed or wrong signature and a missing secret", () => {
    expect(verifyWebhookSignature(body, null, "s3cret")).toBe(false);
    expect(verifyWebhookSignature(body, "", "s3cret")).toBe(false);
    expect(verifyWebhookSignature(body, "abc", "s3cret")).toBe(false);
    expect(verifyWebhookSignature(body, sig, "other")).toBe(false);
    expect(verifyWebhookSignature(`${body} `, sig, "s3cret")).toBe(false);
    expect(verifyWebhookSignature(body, sig, undefined)).toBe(false);
    expect(verifyWebhookSignature(body, sig, "")).toBe(false);
  });
});

describe("parseBalloAdsWebhook", () => {
  it("parses the receipt the mock-integrations service posts", () => {
    const receipt = {
      event: "sms.status",
      id: "sms_1",
      status: "SENT",
      recipients: ["0971234567"],
      occurredAt: "2026-11-30T08:00:00.000Z",
    };
    expect(parseBalloAdsWebhook(JSON.stringify(receipt))).toEqual({
      type: "delivery",
      channel: "sms",
      messageId: "sms_1",
      status: "SENT",
      error: undefined,
      at: "2026-11-30T08:00:00.000Z",
    });
    expect(
      parseBalloAdsWebhook(
        '{"event":"email.status","id":"e1","status":"failed","error":"Bounced"}',
      ),
    ).toMatchObject({ type: "delivery", channel: "email", messageId: "e1", error: "Bounced" });
  });

  it("parses replies", () => {
    expect(
      parseBalloAdsWebhook(
        '{"event":"email.reply","id":"in1","from":"a@b.zm","message":"Yes","subject":"Re: x","inReplyTo":"e1"}',
      ),
    ).toEqual({
      type: "reply",
      channel: "email",
      eventId: "in1",
      from: "a@b.zm",
      body: "Yes",
      subject: "Re: x",
      inReplyTo: "e1",
      at: undefined,
    });
    expect(
      parseBalloAdsWebhook('{"event":"sms.reply","from":"0971234567","message":"ok"}'),
    ).toMatchObject({ type: "reply", channel: "sms", eventId: undefined, body: "ok" });
  });

  it("returns null for anything else", () => {
    expect(parseBalloAdsWebhook("nope")).toBeNull();
    expect(parseBalloAdsWebhook('{"event":"sms.bounce","id":"x"}')).toBeNull();
    expect(parseBalloAdsWebhook('{"event":"sms.status","status":"SENT"}')).toBeNull();
    expect(
      parseBalloAdsWebhook(
        '{"event":"sms.reply","from":"097","message":"x","occurredAt":"yesterday"}',
      ),
    ).toBeNull();
  });
});

describe("replies", () => {
  it("match SMS senders by E.164 phone and email senders by lower-case address", () => {
    expect(replySenderMatch({ channel: "sms", from: "097 123 4567" })).toEqual({
      phones: ["+260971234567", "097 123 4567"],
    });
    expect(replySenderMatch({ channel: "sms", from: "+260971234567" })).toEqual({
      phones: ["+260971234567"],
    });
    expect(replySenderMatch({ channel: "sms", from: "INFRATEL" })).toEqual({
      phones: ["INFRATEL"],
    });
    expect(replySenderMatch({ channel: "email", from: " Ruth@Kafue.ZM " })).toEqual({
      email: "ruth@kafue.zm",
    });
  });

  it("get a title by channel", () => {
    expect(replyTitle({ channel: "sms" })).toBe("SMS reply");
    expect(replyTitle({ channel: "email", subject: " Re: quote " })).toBe("Email reply: Re: quote");
    expect(replyTitle({ channel: "email" })).toBe("Email reply");
  });
});
