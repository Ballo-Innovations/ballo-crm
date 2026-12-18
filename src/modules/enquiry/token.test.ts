import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  CALLBACK_TOKEN_SECONDS,
  signCallbackToken,
  verifyCallbackToken,
  type CallbackToken,
} from "./token";

// The confirmation's token: it names one organisation, lead and task, expires, and only this
// page's own signature fits it.
const SECRET = "a-test-secret-that-is-long-enough-to-use";
const NOW = 1_800_000_000;
const TOKEN: CallbackToken = {
  organisationId: "org_a",
  leadId: "lead_1",
  taskId: "task_1",
  expires: NOW + CALLBACK_TOKEN_SECONDS,
};

const payloadOf = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

/** Signs any payload with the right key, as only the server could. */
function signed(payload: unknown): string {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", `enquiry-callback:${SECRET}`)
    .update(data, "utf8")
    .digest("base64url");
  return `${data}.${sig}`;
}

describe("the call request token", () => {
  it("names the organisation, lead and task, and expires in a week", () => {
    expect(CALLBACK_TOKEN_SECONDS).toBe(604_800);
    const token = signCallbackToken(TOKEN, SECRET);
    expect(verifyCallbackToken(token, SECRET, NOW)).toEqual(TOKEN);
    expect(payloadOf(token)).toEqual({
      k: "callback",
      o: "org_a",
      l: "lead_1",
      t: "task_1",
      e: NOW + CALLBACK_TOKEN_SECONDS,
    });
  });

  it("can name a task on an account, with no lead", () => {
    const token = signCallbackToken({ ...TOKEN, leadId: null }, SECRET);
    expect(verifyCallbackToken(token, SECRET, NOW)?.leadId).toBeNull();
  });

  it("refuses a token once it has expired", () => {
    const token = signCallbackToken(TOKEN, SECRET);
    expect(verifyCallbackToken(token, SECRET, TOKEN.expires)).toEqual(TOKEN);
    expect(verifyCallbackToken(token, SECRET, TOKEN.expires + 1)).toBeNull();
  });

  it("refuses a token with a changed task, organisation or signature", () => {
    const token = signCallbackToken(TOKEN, SECRET);
    const [, sig] = token.split(".");
    const other = Buffer.from(
      JSON.stringify({ ...payloadOf(token), t: "task_2" }),
      "utf8",
    ).toString("base64url");
    expect(verifyCallbackToken(`${other}.${sig}`, SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(`${token}x`, SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(token, `${SECRET}-other`, NOW)).toBeNull();
  });

  it("refuses another link's signature made with the same secret", () => {
    const payload = token64({ k: "callback", o: "org_a", l: "lead_1", t: "task_1", e: NOW + 60 });
    const oauth = createHmac("sha256", `channel-oauth:${SECRET}`)
      .update(payload, "utf8")
      .digest("base64url");
    expect(verifyCallbackToken(`${payload}.${oauth}`, SECRET, NOW)).toBeNull();
  });

  it("refuses anything that is not a call request's token", () => {
    expect(verifyCallbackToken(undefined, SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken("", SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken("just-one-part", SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken("a.b.c", SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(signed({ ...payloadOf(signCallbackToken(TOKEN, SECRET)), k: "other" }), SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(signed({ k: "callback", o: "org_a", l: 7, t: "task_1", e: NOW + 60 }), SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(signed({ k: "callback", o: "org_a", l: null, t: 7, e: NOW + 60 }), SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(signed({ k: "callback", o: "org_a", l: null, t: "task_1", e: "soon" }), SECRET, NOW)).toBeNull();
    expect(verifyCallbackToken(signed("not an object"), SECRET, NOW)).toBeNull();
    const notJson = Buffer.from("{not json", "utf8").toString("base64url");
    const sig = createHmac("sha256", `enquiry-callback:${SECRET}`).update(notJson, "utf8").digest("base64url");
    expect(verifyCallbackToken(`${notJson}.${sig}`, SECRET, NOW)).toBeNull();
  });
});

function token64(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}
