import { describe, expect, it } from "vitest";

import {
  assertOk,
  buildEmailRequest,
  buildSmsRequest,
  errorMessageFromBody,
  IntegrationError,
  joinUrl,
  mapEspfStatus,
  mapSmsStatus,
  parseEmailResponse,
  parseSmsResponse,
  pickString,
  requireString,
  toFailure,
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
      recipients: ["0971234567"],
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
    expect(buildEmailRequest({ ...base, text: "plain" })).toEqual({
      recipients: ["a@b.zm"],
      subject: "S",
      message: "plain",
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
