import { describe, expect, it } from "vitest";

import {
  failureMessage,
  numberHealth,
  readSignupConfig,
  readWorkspaceNumber,
  workspaceWebhookUrl,
} from "./service";

describe("readSignupConfig", () => {
  it("reads BalloAds' Embedded Signup settings", () => {
    expect(
      readSignupConfig({
        enabled: true,
        appId: "123",
        configId: "cfg",
        graphApiVersion: "v22.0",
        sessionInfoVersion: "3",
      }),
    ).toEqual({ appId: "123", configId: "cfg", graphVersion: "v22.0", sessionInfoVersion: "3" });
  });
  it("is null when switched off or incomplete, and defaults a bad version", () => {
    expect(readSignupConfig({ enabled: false, appId: "1", configId: "c" })).toBeNull();
    expect(readSignupConfig({ enabled: true, appId: "1" })).toBeNull();
    expect(readSignupConfig(null)).toBeNull();
    expect(
      readSignupConfig({ enabled: true, appId: "1", configId: "c", graphApiVersion: "x" })
        ?.graphVersion,
    ).toBe("v22.0");
  });
});

describe("readWorkspaceNumber", () => {
  it("reads a connection", () => {
    expect(
      readWorkspaceNumber({
        workspaceId: "w1",
        phoneNumberId: "555",
        businessAccountId: "777",
        displayPhoneNumber: "+260 97 555 0101",
        verifiedName: "Luangwa Networks",
        tokenExpiresAt: "2027-02-01T00:00:00Z",
        phoneRegistered: false,
      }),
    ).toEqual({
      phoneNumberId: "555",
      businessAccountId: "777",
      displayPhoneNumber: "+260 97 555 0101",
      verifiedName: "Luangwa Networks",
      tokenExpiresAt: new Date("2027-02-01T00:00:00Z"),
      phoneRegistered: false,
    });
  });
  it("is null without the ids", () => {
    expect(readWorkspaceNumber({ phoneNumberId: "555" })).toBeNull();
  });
});

describe("failureMessage", () => {
  it("prefers ProblemDetails detail, then error message, then the fallback", () => {
    expect(
      failureMessage({ title: "Meta Graph request failed", detail: "Code expired" }, "x"),
    ).toBe("Code expired");
    expect(failureMessage({ error: { message: "Taken" } }, "x")).toBe("Taken");
    expect(failureMessage("<html>", "Fallback")).toBe("Fallback");
  });
});

describe("workspaceWebhookUrl", () => {
  it("names the workspace by its slug", () => {
    expect(workspaceWebhookUrl("https://crm.test/", "luangwa networks")).toBe(
      "https://crm.test/api/v1/webhooks/balloads?org=luangwa%20networks",
    );
  });
});

describe("numberHealth", () => {
  const now = new Date("2026-12-08T00:00:00Z");
  it("is connected without an expiry or with weeks left", () => {
    expect(numberHealth(null, now)).toBe("CONNECTED");
    expect(numberHealth(new Date("2027-01-30T00:00:00Z"), now)).toBe("CONNECTED");
  });
  it("warns in the last week and after expiry", () => {
    expect(numberHealth(new Date("2026-12-10T00:00:00Z"), now)).toBe("EXPIRING");
    expect(numberHealth(new Date("2026-12-07T00:00:00Z"), now)).toBe("EXPIRED");
  });
});
