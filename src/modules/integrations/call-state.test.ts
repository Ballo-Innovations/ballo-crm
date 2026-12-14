import { describe, expect, it } from "vitest";

import { HttpTelephonyAdapter } from "./adapters/mock";
import { getAdapter, providerFor, type RegistryConfig } from "./registry";
import { callInProgress, mapCallOutcome, parseCallState } from "./service";
import type { HttpClient, HttpRequest, IntegrationLogEntry } from "./types";

// E14-11: what a telephony provider's words mean, and the live adapter beside the mock.

describe("mapCallOutcome: provider words to Answered, No answer, Busy or Voicemail", () => {
  it.each([
    ["ANSWERED", "ANSWERED"],
    ["completed", "ANSWERED"],
    ["NORMAL_CLEARING", "ANSWERED"],
    ["no-answer", "NO_ANSWER"],
    ["NO_ANSWER", "NO_ANSWER"],
    ["No Answer", "NO_ANSWER"],
    ["ORIGINATOR_CANCEL", "NO_ANSWER"],
    ["failed", "NO_ANSWER"],
    ["busy", "BUSY"],
    ["USER_BUSY", "BUSY"],
    ["CALL_REJECTED", "BUSY"],
    ["voicemail", "VOICEMAIL"],
    ["machine_start", "VOICEMAIL"],
    ["Answering Machine", "VOICEMAIL"],
  ] as const)("%s is %s", (raw, outcome) => {
    expect(mapCallOutcome(raw)).toBe(outcome);
  });

  it("reads a word it does not know from the call's length", () => {
    expect(mapCallOutcome("SOMETHING_NEW", 42)).toBe("ANSWERED");
    expect(mapCallOutcome("SOMETHING_NEW", 0)).toBe("NO_ANSWER");
    expect(mapCallOutcome(undefined)).toBe("NO_ANSWER");
    expect(mapCallOutcome(undefined, 10)).toBe("ANSWERED");
  });
});

describe("callInProgress", () => {
  it("knows the words for a call that is still going", () => {
    for (const w of ["queued", "Ringing", "in-progress", "IN_PROGRESS", "initiated"]) {
      expect(callInProgress(w)).toBe(true);
    }
    for (const w of ["completed", "busy", "failed", undefined]) {
      expect(callInProgress(w)).toBe(false);
    }
  });
});

describe("parseCallState", () => {
  it("a completed call carries its length, outcome and start", () => {
    expect(
      parseCallState({
        callId: "c1",
        status: "COMPLETED",
        outcome: "ANSWERED",
        durationSeconds: 200,
        startedAt: "2031-03-05T08:00:00.000Z",
      }),
    ).toEqual({
      callId: "c1",
      durationSeconds: 200,
      ended: true,
      outcome: "ANSWERED",
      startedAt: "2031-03-05T08:00:00.000Z",
    });
  });

  it("the outcome word wins over a status that only says the call ended", () => {
    expect(parseCallState({ id: "c2", status: "completed", hangupCause: "USER_BUSY" })).toEqual({
      callId: "c2",
      ended: true,
      outcome: "BUSY",
    });
    expect(
      parseCallState({
        callId: "c3",
        status: "COMPLETED",
        outcome: "VOICEMAIL",
        voicemailLeft: true,
      }),
    ).toMatchObject({ outcome: "VOICEMAIL", voicemailLeft: true });
  });

  it("a call that is ringing has not ended and has no outcome yet", () => {
    expect(parseCallState({ data: { callId: "c4", status: "ringing" } })).toEqual({
      callId: "c4",
      ended: false,
    });
  });

  it("a body with an id and nothing else is only the id", () => {
    expect(parseCallState({ callId: "c-9" })).toEqual({ callId: "c-9" });
  });

  it("a status read uses the id that was asked for, and no id at all is an error", () => {
    expect(parseCallState({ status: "busy" }, "c5")).toMatchObject({
      callId: "c5",
      outcome: "BUSY",
    });
    expect(() => parseCallState({ status: "busy" })).toThrow(/no call id/);
  });

  it("a length that is not a number is left out", () => {
    expect(parseCallState({ callId: "c6", durationSeconds: "soon" })).toEqual({ callId: "c6" });
    expect(parseCallState({ callId: "c6", duration: -4 })).toEqual({ callId: "c6" });
  });
});

function harness(answer: (req: HttpRequest) => { status: number; body: unknown }) {
  const calls: HttpRequest[] = [];
  const logs: IntegrationLogEntry[] = [];
  const http: HttpClient = async (req) => {
    calls.push(req);
    return answer(req);
  };
  const log = async (entry: IntegrationLogEntry) => {
    logs.push(entry);
    return { id: `log${logs.length}` };
  };
  return { calls, logs, http, log, now: () => 1_000 };
}

const config = (mode: "mock" | "live", apiUrl?: string): RegistryConfig => ({
  mode,
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
  telephony: { apiUrl, apiKey: "tel-s3cr3t-key" },
});

describe("which telephony adapter serves a call", () => {
  it("the mock in mock mode, and in live mode until an address is configured", () => {
    expect(providerFor("telephony", "mock", { telephony: true })).toBe("mock");
    expect(providerFor("telephony", "live")).toBe("mock");
    expect(providerFor("telephony", "live", { telephony: true })).toBe("telephony");
    const h = harness(() => ({ status: 200, body: { callId: "c1" } }));
    expect(getAdapter("telephony", { ...h, config: config("live") }).provider).toBe("mock");
    const live = getAdapter("telephony", {
      ...h,
      config: config("live", "https://tel.example/v1"),
    });
    expect(live.provider).toBe("telephony");
    expect(live.impl).toBeInstanceOf(HttpTelephonyAdapter);
  });
});

describe("live telephony adapter", () => {
  it("places the call with the key in the header and reads the state it gets back", async () => {
    const h = harness(() => ({ status: 201, body: { callId: "live-1", status: "ringing" } }));
    const tel = getAdapter("telephony", {
      ...h,
      config: config("live", "https://tel.example/v1/"),
    });
    const res = await tel.call("+260971234567", "+260211250000", { voicemail: "Call me back." });
    expect(res).toEqual({ ok: true, data: { callId: "live-1", ended: false }, logId: "log1" });
    expect(h.calls[0]).toMatchObject({
      method: "POST",
      url: "https://tel.example/v1/calls",
      headers: { authorization: "Bearer tel-s3cr3t-key" },
      body: { to: "+260971234567", from: "+260211250000", voicemail: "Call me back." },
    });
    // The log has one row for the call, without the key or the words of the message.
    expect(h.logs[0]).toMatchObject({ adapter: "TELEPHONY", status: "OK" });
    expect(h.logs[0]!.payload.request).toEqual({
      to: "+260971234567",
      from: "+260211250000",
      voicemail: true,
    });
    expect(JSON.stringify(h.logs)).not.toContain("s3cr3t");
    expect(JSON.stringify(h.logs)).not.toContain("Call me back");
  });

  it("asks how a call is doing by its id", async () => {
    const h = harness(() => ({
      status: 200,
      body: { status: "completed", hangupCause: "NO_ANSWER", durationSeconds: 0 },
    }));
    const tel = getAdapter("telephony", { ...h, config: config("live", "https://tel.example/v1") });
    expect(await tel.status("live 1")).toMatchObject({
      ok: true,
      data: { callId: "live 1", ended: true, outcome: "NO_ANSWER", durationSeconds: 0 },
    });
    expect(h.calls[0]).toMatchObject({
      method: "GET",
      url: "https://tel.example/v1/calls/live%201",
    });
  });

  it("a provider error is a failed result with its message, logged, never a throw", async () => {
    const h = harness(() => ({ status: 402, body: { message: "Not enough airtime." } }));
    const tel = getAdapter("telephony", { ...h, config: config("live", "https://tel.example/v1") });
    expect(await tel.call("+260971234567", "+260211250000")).toMatchObject({
      ok: false,
      error: { code: "HTTP", message: "Not enough airtime.", httpStatus: 402 },
    });
    expect(h.logs[0]).toMatchObject({ adapter: "TELEPHONY", status: "FAILED" });
  });
});

describe("mock telephony adapter", () => {
  it("passes the voicemail message only when there is one, and reads a call back", async () => {
    const h = harness((req) =>
      req.method === "GET"
        ? { status: 200, body: { callId: "m1", status: "COMPLETED", outcome: "BUSY" } }
        : {
            status: 200,
            body: { callId: "m1", status: "COMPLETED", outcome: "VOICEMAIL", voicemailLeft: true },
          },
    );
    const tel = getAdapter("telephony", { ...h, config: config("mock") });
    await tel.call("1", "2");
    expect(h.calls[0]!.body).toEqual({ to: "1", from: "2" });
    const left = await tel.call("1", "2", { voicemail: "Call me back." });
    expect(h.calls[1]!.body).toEqual({ to: "1", from: "2", voicemail: "Call me back." });
    expect(left).toMatchObject({ ok: true, data: { outcome: "VOICEMAIL", voicemailLeft: true } });
    expect(await tel.status("m1")).toMatchObject({ ok: true, data: { outcome: "BUSY" } });
    expect(h.calls[2]!.url).toBe("http://mock-integrations:4100/telephony/calls/m1");
  });
});
