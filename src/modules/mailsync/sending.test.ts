import { describe, expect, it } from "vitest";

import {
  BOUNCED_TEXT,
  SEND_LIMITS,
  bounceOf,
  checkDkim,
  checkDmarc,
  checkSpf,
  domainReport,
  isBounced,
  sendingDomains,
  throttle,
  throttleText,
} from "./sending";

// E14-10: the throttling and bounce rules, and what a domain's SPF, DKIM and DMARC records say.

const NOW = new Date("2026-12-14T10:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describe("throttle", () => {
  it("lets a send through under both limits", () => {
    expect(throttle([], "GOOGLE", NOW)).toEqual({ ok: true });
    const some = Array.from({ length: SEND_LIMITS.GOOGLE.hour - 1 }, (_, i) => ago(i + 1));
    expect(throttle(some, "GOOGLE", NOW)).toEqual({ ok: true });
  });

  it("stops at the hourly limit until the oldest send of the hour is an hour old", () => {
    // One a minute, the newest just now: the oldest is 59 minutes old.
    const sent = Array.from({ length: SEND_LIMITS.GOOGLE.hour }, (_, i) => ago(i));
    const t = throttle(sent, "GOOGLE", NOW);
    expect(t).toEqual({
      ok: false,
      window: "hour",
      limit: SEND_LIMITS.GOOGLE.hour,
      retryAt: new Date(ago(SEND_LIMITS.GOOGLE.hour - 1).getTime() + 3_600_000),
    });
  });

  it("does not count sends older than the hour against the hour", () => {
    const sent = Array.from({ length: SEND_LIMITS.GOOGLE.hour }, (_, i) => ago(61 + i));
    expect(throttle(sent, "GOOGLE", NOW)).toEqual({ ok: true });
  });

  it("stops at the daily limit, which wins over the hourly one", () => {
    const limit = SEND_LIMITS.MICROSOFT.day;
    // Spread over 20 hours, so no single hour is full.
    const sent = Array.from({ length: limit }, (_, i) => ago(90 + i * 4));
    const t = throttle(sent, "MICROSOFT", NOW);
    expect(t.ok).toBe(false);
    if (t.ok) return;
    expect(t.window).toBe("day");
    expect(t.limit).toBe(limit);
    // The oldest of them drops out of the 24 hours first.
    expect(t.retryAt).toEqual(new Date(ago(90 + (limit - 1) * 4).getTime() + 86_400_000));
  });

  it("says when to try again", () => {
    const hour = { ok: false as const, window: "hour" as const, limit: 60, retryAt: NOW };
    expect(throttleText(hour, "12:05")).toContain("60 emails from your mailbox in the last hour");
    expect(throttleText(hour, "12:05")).toContain("after 12:05");
    expect(throttleText({ ...hour, window: "day", limit: 400 }, "09:00")).toContain(
      "last 24 hours",
    );
  });
});

describe("bounceOf", () => {
  const notice = {
    from: { address: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>" },
    to: [{ address: "rep@luangwa.example" }],
    subject: "Delivery Status Notification (Failure)",
    snippet:
      "Address not found. Your message wasn't delivered to gone@customer.example because the address couldn't be found. 550 5.1.1 The email account that you tried to reach does not exist.",
    body: null,
  };

  it("reads a hard bounce and who it was for", () => {
    expect(bounceOf(notice)).toEqual({ address: "gone@customer.example", hard: true });
  });

  it("prefers the recipient the provider names", () => {
    expect(bounceOf({ ...notice, failedRecipients: ["Named@customer.example"] })).toEqual({
      address: "named@customer.example",
      hard: true,
    });
  });

  it("a full mailbox or a delay is a bounce but not a hard one", () => {
    expect(
      bounceOf({
        ...notice,
        subject: "Delivery Status Notification (Delay)",
        snippet: "Delivery to full@customer.example is delayed. The mailbox is full. 452 4.2.2",
      }),
    ).toEqual({ address: "full@customer.example", hard: false });
  });

  it("is not a bounce from an ordinary sender or with an ordinary subject", () => {
    expect(bounceOf({ ...notice, from: { address: "buyer@customer.example" } })).toBeNull();
    expect(bounceOf({ ...notice, subject: "Hello" })).toBeNull();
    expect(bounceOf({ ...notice, from: { address: "nonsense" } })).toBeNull();
  });

  it("never names the mailbox's owner or the bounce sender as the failed address", () => {
    expect(
      bounceOf({
        ...notice,
        snippet: "rep@luangwa.example: your message to postmaster@customer.example failed. 550",
      }),
    ).toEqual({ address: null, hard: true });
  });
});

describe("isBounced", () => {
  it("holds only while the bounced address is still the email", () => {
    expect(isBounced("Gone@customer.example", "gone@customer.example")).toBe(true);
    expect(isBounced("new@customer.example", "gone@customer.example")).toBe(false);
    expect(isBounced("gone@customer.example", null)).toBe(false);
    expect(isBounced(null, "gone@customer.example")).toBe(false);
    expect(BOUNCED_TEXT).toContain("undeliverable");
  });
});

describe("checkSpf", () => {
  it("passes when the one record names the provider", () => {
    expect(checkSpf(["v=spf1 include:_spf.google.com ~all", "other=1"], "GOOGLE").state).toBe("ok");
  });
  it("is missing with no record, with the record to add", () => {
    const c = checkSpf(["google-site-verification=abc"], "MICROSOFT");
    expect(c.state).toBe("missing");
    expect(c.fix).toContain("v=spf1 include:spf.protection.outlook.com ~all");
  });
  it("warns on two records, on the provider left out, and on +all", () => {
    expect(checkSpf(["v=spf1 ~all", "v=spf1 -all"], "GOOGLE").state).toBe("warn");
    const other = checkSpf(["v=spf1 include:mail.example ~all"], "GOOGLE");
    expect(other.state).toBe("warn");
    expect(other.fix).toContain("include:_spf.google.com");
    expect(checkSpf(["v=spf1 include:_spf.google.com +all"], "GOOGLE").state).toBe("warn");
  });
  it("says nothing when the lookup failed", () => {
    expect(checkSpf(null, "GOOGLE").state).toBe("unknown");
  });
});

describe("checkDkim and checkDmarc", () => {
  it("finds a published key", () => {
    expect(checkDkim(["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"], "GOOGLE").state).toBe(
      "ok",
    );
    const none = checkDkim([], "MICROSOFT");
    expect(none.state).toBe("missing");
    expect(none.fix).toContain("CNAME");
    expect(checkDkim([], "GOOGLE").fix).toContain("Google Workspace");
    expect(checkDkim(null, "GOOGLE").state).toBe("unknown");
  });
  it("reads the DMARC policy", () => {
    expect(checkDmarc(["v=DMARC1; p=reject; rua=mailto:d@x.example"]).state).toBe("ok");
    expect(checkDmarc(["v=DMARC1; p=quarantine"]).detail).toContain("quarantine");
    expect(checkDmarc(["v=DMARC1; p=none"]).state).toBe("warn");
    expect(checkDmarc(["v=DMARC1"]).state).toBe("warn");
    const none = checkDmarc(["something else"]);
    expect(none.state).toBe("missing");
    expect(none.fix).toContain("_dmarc");
    expect(checkDmarc(null).state).toBe("unknown");
  });
});

describe("domain reports", () => {
  it("has nothing to set on a public mail domain", () => {
    const r = domainReport("gmail.com", "GOOGLE", { spf: [], dkim: [], dmarc: [] });
    expect(r.managed).toBe(true);
    expect([r.spf.state, r.dkim.state, r.dmarc.state]).toEqual(["ok", "ok", "ok"]);
  });
  it("checks a company domain", () => {
    const r = domainReport("luangwa.example", "GOOGLE", {
      spf: ["v=spf1 include:_spf.google.com -all"],
      dkim: [],
      dmarc: null,
    });
    expect(r.managed).toBe(false);
    expect([r.spf.state, r.dkim.state, r.dmarc.state]).toEqual(["ok", "missing", "unknown"]);
  });
  it("lists each sending domain once, by name", () => {
    expect(
      sendingDomains([
        { address: "b@zeta.example", provider: "MICROSOFT" },
        { address: "A@Alpha.example", provider: "GOOGLE" },
        { address: "c@alpha.example", provider: "MICROSOFT" },
        { address: "rubbish", provider: "GOOGLE" },
      ]),
    ).toEqual([
      { domain: "alpha.example", provider: "GOOGLE" },
      { domain: "zeta.example", provider: "MICROSOFT" },
    ]);
  });
});
