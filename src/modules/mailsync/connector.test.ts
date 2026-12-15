import { describe, expect, it } from "vitest";

import type { HttpClient, HttpRequest } from "@/modules/integrations/types";

import {
  buildMime,
  cleanMessageId,
  connectorFor,
  googleConnector,
  microsoftConnector,
  mockConnector,
  parseAddressList,
  providerAvailable,
  type MailboxAppSettings,
} from "./connector";

// E17-05, E21-21: the connectors against fixtures. No live call: every provider answer here is
// a canned response.

const NOW = new Date("2026-12-14T10:00:00Z");
const now = () => NOW;
const window = { since: new Date("2026-12-01T00:00:00Z"), until: NOW };

function fake(answer: (req: HttpRequest) => unknown) {
  const calls: HttpRequest[] = [];
  const http: HttpClient = async (req) => {
    calls.push(req);
    return { status: 200, body: answer(req) };
  };
  return { http, calls };
}

describe("helpers", () => {
  it("parses an address list with names and quoted commas", () => {
    expect(parseAddressList('"Phiri, Ann" <ann@example.com>, bob@example.com, rubbish')).toEqual([
      { address: "ann@example.com", name: "Phiri, Ann" },
      { address: "bob@example.com", name: null },
    ]);
    expect(parseAddressList(null)).toEqual([]);
  });
  it("cleans a Message-ID", () => {
    expect(cleanMessageId(" <abc@mail.example> ")).toBe("abc@mail.example");
    expect(cleanMessageId("")).toBeNull();
  });
  it("builds a message whose headers cannot be injected", () => {
    const mime = buildMime(
      {
        from: "rep@luangwa.example",
        to: "buyer@customer.example\r\nBcc: thief@else.example",
        subject: "Hello\r\nX-Bad: 1",
        text: "Body",
        inReplyTo: "abc@mail.example",
      },
      "new@luangwa.example",
    );
    const head = mime.split("\r\n\r\n")[0]!.split("\r\n");
    expect(head).toContain("To: buyer@customer.example Bcc: thief@else.example");
    expect(head).toContain("Subject: Hello X-Bad: 1");
    expect(head).toContain("In-Reply-To: <abc@mail.example>");
    expect(head).toContain("Message-ID: <new@luangwa.example>");
    expect(head.filter((h) => h.startsWith("Bcc:"))).toEqual([]);
    expect(Buffer.from(mime.split("\r\n\r\n")[1]!, "base64").toString("utf8")).toBe("Body");
  });
});

describe("availability", () => {
  const base: MailboxAppSettings = { mode: "mock", appEnv: "dev", google: {}, microsoft: {} };
  it("the mock serves everything except on prod", () => {
    expect(providerAvailable("google", base)).toBe(true);
    expect(providerAvailable("microsoft", { ...base, appEnv: "prod" })).toBe(false);
  });
  it("a live provider needs its app credentials", () => {
    const live = { ...base, mode: "live" as const, google: { clientId: "id", clientSecret: "s" } };
    expect(providerAvailable("google", live)).toBe(true);
    expect(providerAvailable("microsoft", live)).toBe(false);
  });
});

describe("the mock", () => {
  const mock = mockConnector("google", now);
  it("grants at once, back to the callback, as the signed-in address", async () => {
    const url = new URL(
      mock.authorizeUrl("st", "https://crm.test/mailbox/google/callback", "Rep@Luangwa.example"),
    );
    expect(url.origin + url.pathname).toBe("https://crm.test/mailbox/google/callback");
    expect(url.searchParams.get("state")).toBe("st");
    const grant = await mock.exchange(url.searchParams.get("code")!, "");
    expect(grant.address).toBe("rep@luangwa.example");
    expect(grant.token.refreshToken).toBeTruthy();
  });
  it("has mail with the known addresses, the kinds to skip, and stable ids", async () => {
    const grant = await mock.exchange(
      new URL(
        mock.authorizeUrl("st", "https://crm.test/cb", "rep@luangwa.example"),
      ).searchParams.get("code")!,
      "",
    );
    const w = { ...window, hints: ["buyer@customer.example"] };
    const first = await mock.listMail(grant.token.accessToken, w);
    const again = await mock.listMail(grant.token.accessToken, w);
    expect(first.map((m) => m.id)).toEqual(again.map((m) => m.id));
    expect(first.filter((m) => m.to[0]?.address === "buyer@customer.example")).toHaveLength(1);
    expect(first.filter((m) => m.from.address === "buyer@customer.example")).toHaveLength(1);
    expect(first.some((m) => m.list)).toBe(true);
    expect(first.some((m) => m.from.address.startsWith("no-reply@"))).toBe(true);
    const meetings = await mock.listMeetings(grant.token.accessToken, w);
    expect(meetings).toHaveLength(1);
    expect(meetings[0]!.endsAt.getTime()).toBeLessThan(NOW.getTime());
  });
  it("is what mock mode hands out", () => {
    const s: MailboxAppSettings = { mode: "mock", appEnv: "dev", google: {}, microsoft: {} };
    const c = connectorFor("microsoft", s, fake(() => ({})).http, now);
    expect(c.authorizeUrl("st", "https://crm.test/cb")).toContain("code=mock_microsoft_");
  });
});

describe("Google", () => {
  it("builds the consent address with offline access", () => {
    const g = googleConnector({ clientId: "cid", clientSecret: "sec" }, fake(() => ({})).http, now);
    const url = new URL(
      g.authorizeUrl("st", "https://crm.test/mailbox/google/callback", "rep@x.example"),
    );
    expect(url.host).toBe("accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe("cid");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("scope")).toContain("gmail.readonly");
    expect(url.toString()).not.toContain("sec");
  });
  it("exchanges the code and reads the mailbox's address", async () => {
    const { http, calls } = fake((req) =>
      req.url.includes("/token")
        ? { access_token: "at", refresh_token: "rt", expires_in: 3600 }
        : { emailAddress: "Rep@Luangwa.example" },
    );
    const grant = await googleConnector(
      { clientId: "cid", clientSecret: "sec" },
      http,
      now,
    ).exchange("code1", "https://crm.test/cb");
    expect(grant.address).toBe("rep@luangwa.example");
    expect(grant.token).toEqual({
      accessToken: "at",
      refreshToken: "rt",
      expiresAt: new Date(NOW.getTime() + 3_600_000),
    });
    expect(calls[0]!.form).toMatchObject({ code: "code1", grant_type: "authorization_code" });
    expect(calls[1]!.headers).toMatchObject({ authorization: "Bearer at" });
  });
  it("maps a message's headers", async () => {
    const { http } = fake((req) => {
      if (req.url.includes("/messages?")) return { messages: [{ id: "g1" }] };
      return {
        snippet: "Please send the quote.",
        internalDate: String(NOW.getTime()),
        payload: {
          headers: [
            { name: "From", value: "Buyer <buyer@customer.example>" },
            { name: "To", value: "rep@luangwa.example" },
            { name: "Subject", value: "Quote" },
            { name: "Message-ID", value: "<m1@mail.example>" },
            { name: "List-Unsubscribe", value: "<mailto:x@y.example>" },
            { name: "Sensitivity", value: "Private" },
          ],
        },
      };
    });
    const [m] = await googleConnector({ clientId: "c", clientSecret: "s" }, http, now).listMail(
      "at",
      window,
    );
    expect(m).toMatchObject({
      id: "m1@mail.example",
      from: { address: "buyer@customer.example", name: "Buyer" },
      to: [{ address: "rep@luangwa.example", name: null }],
      subject: "Quote",
      snippet: "Please send the quote.",
      list: true,
      automated: false,
      private: true,
      body: null,
    });
    expect(m!.at).toEqual(NOW);
  });
  it("maps calendar entries, skipping all-day ones", async () => {
    const { http } = fake(() => ({
      items: [
        { iCalUID: "allday", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } },
        {
          iCalUID: "uid1",
          summary: "Review",
          status: "confirmed",
          visibility: "private",
          start: { dateTime: "2026-12-10T09:00:00Z" },
          end: { dateTime: "2026-12-10T09:45:00Z" },
          organizer: { email: "rep@luangwa.example" },
          attendees: [{ email: "Buyer@customer.example", displayName: "Buyer" }],
        },
      ],
    }));
    const out = await googleConnector({ clientId: "c", clientSecret: "s" }, http, now).listMeetings(
      "at",
      window,
    );
    expect(out).toEqual([
      {
        id: "uid1",
        title: "Review",
        startsAt: new Date("2026-12-10T09:00:00Z"),
        endsAt: new Date("2026-12-10T09:45:00Z"),
        organizer: { address: "rep@luangwa.example", name: null },
        attendees: [{ address: "buyer@customer.example", name: "Buyer" }],
        private: true,
        cancelled: false,
      },
    ]);
  });
  it("turns a refused call into an error with its status", async () => {
    const http: HttpClient = async () => ({ status: 401, body: { error: { message: "Invalid" } } });
    await expect(
      googleConnector({ clientId: "c", clientSecret: "s" }, http, now).listMail("at", window),
    ).rejects.toMatchObject({ httpStatus: 401 });
  });
});

describe("Microsoft", () => {
  it("maps a message and a calendar entry", async () => {
    const { http } = fake((req) =>
      req.url.includes("/calendarView")
        ? {
            value: [
              {
                iCalUId: "uid2",
                subject: "Demo",
                isCancelled: true,
                sensitivity: "normal",
                start: { dateTime: "2026-12-10T09:00:00.0000000" },
                end: { dateTime: "2026-12-10T10:00:00.0000000" },
                organizer: { emailAddress: { address: "rep@luangwa.example" } },
                attendees: [{ emailAddress: { address: "buyer@customer.example", name: "Buyer" } }],
              },
            ],
          }
        : {
            value: [
              {
                internetMessageId: "<m2@mail.example>",
                subject: "Hello",
                bodyPreview: "Hi there",
                receivedDateTime: "2026-12-10T09:00:00Z",
                sensitivity: "confidential",
                from: { emailAddress: { address: "Buyer@customer.example", name: "Buyer" } },
                toRecipients: [{ emailAddress: { address: "rep@luangwa.example" } }],
                internetMessageHeaders: [{ name: "Precedence", value: "bulk" }],
              },
            ],
          },
    );
    const ms = microsoftConnector({ clientId: "c", clientSecret: "s" }, http, now);
    const [m] = await ms.listMail("at", window);
    expect(m).toMatchObject({
      id: "m2@mail.example",
      from: { address: "buyer@customer.example", name: "Buyer" },
      subject: "Hello",
      snippet: "Hi there",
      automated: true,
      private: true,
    });
    const [e] = await ms.listMeetings("at", window);
    expect(e).toMatchObject({
      id: "uid2",
      title: "Demo",
      cancelled: true,
      startsAt: new Date("2026-12-10T09:00:00Z"),
      endsAt: new Date("2026-12-10T10:00:00Z"),
    });
  });
  it("sends through a draft and returns the Message-ID Microsoft gave it", async () => {
    const { http, calls } = fake((req) =>
      req.url.endsWith("/messages")
        ? { id: "d1", internetMessageId: "<sent@outlook.example>" }
        : {},
    );
    const out = await microsoftConnector({ clientId: "c", clientSecret: "s" }, http, now).send(
      "at",
      {
        from: "rep@luangwa.example",
        to: "buyer@customer.example",
        subject: "Hi",
        text: "Body",
      },
    );
    expect(out.id).toBe("sent@outlook.example");
    expect(calls[1]!.url).toContain("/messages/d1/send");
  });
});
