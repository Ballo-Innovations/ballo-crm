// mailsync module - the mailbox connector (E17-05, E14-10, E21-21): one interface, a mock and
// the two live providers (Google, Microsoft), chosen by INTEGRATION_MODE. Live calls use each
// provider's REST API over the shared HttpClient; nothing here touches the database. A live
// provider works once its OAuth app credentials are set (GOOGLE_OAUTH_*, MICROSOFT_OAUTH_*).

import { createHash } from "node:crypto";

import { IntegrationError } from "@/modules/integrations/service";
import type { HttpClient, HttpResponse } from "@/modules/integrations/types";

import {
  normaliseAddress,
  type MailItem,
  type MailboxProviderKey,
  type MeetingItem,
  type Person,
} from "./service";

export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: Date | null };
export type Grant = { token: TokenSet; address: string; scopes: string[] };

export type Window = {
  since: Date;
  until: Date;
  /** Ask for the whole text of each mail, not only the snippet. */
  fullBody?: boolean;
  /** Mock only: addresses the organisation knows, so the sample mailbox has mail with them. */
  hints?: readonly string[];
};

export type OutgoingMail = {
  from: string;
  to: string;
  subject: string;
  text: string;
  /** The Message-ID this answers, so the provider threads it. */
  inReplyTo?: string | null;
};

export interface MailboxConnector {
  /** Where the user's browser goes to grant access. */
  authorizeUrl(state: string, redirectUri: string, loginHint?: string | null): string;
  exchange(code: string, redirectUri: string): Promise<Grant>;
  refresh(refreshToken: string): Promise<TokenSet>;
  listMail(accessToken: string, window: Window): Promise<MailItem[]>;
  listMeetings(accessToken: string, window: Window): Promise<MeetingItem[]>;
  /** Sends as the mailbox's owner (E14-10). Returns the new mail's Message-ID. */
  send(accessToken: string, mail: OutgoingMail): Promise<{ id: string }>;
  revoke(token: TokenSet): Promise<void>;
}

export type MailboxAppSettings = {
  mode: "mock" | "live";
  /** The mock never runs on prod: a made-up mailbox must not write to real records. */
  appEnv: "local" | "dev" | "stage" | "prod";
  google: { clientId?: string; clientSecret?: string };
  microsoft: { clientId?: string; clientSecret?: string };
};

/** Whether the provider can be connected on this server. */
export function providerAvailable(p: MailboxProviderKey, s: MailboxAppSettings): boolean {
  if (s.mode === "mock") return s.appEnv !== "prod";
  const app = s[p];
  return !!(app.clientId && app.clientSecret);
}

/** The most mail or meetings one sync reads. More waits for the next one. */
export const SYNC_PAGE_LIMIT = 200;

// ---------- helpers ----------

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function ok(res: HttpResponse, what: string): Record<string, unknown> {
  if (res.status >= 200 && res.status < 300) return rec(res.body);
  const body = rec(res.body);
  const message =
    str(rec(body.error).message) ?? str(body.error_description) ?? `HTTP ${res.status}`;
  throw new IntegrationError("HTTP", `${what}: ${message}`, res.status);
}

const expiry = (expiresIn: unknown, now: Date): Date | null => {
  const s = Number(expiresIn);
  return Number.isFinite(s) && s > 0 ? new Date(now.getTime() + s * 1000) : null;
};

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** "Ann Phiri <ann@example.com>, bob@example.com" as people. Commas inside quotes are kept. */
export function parseAddressList(raw: string | null | undefined): Person[] {
  if (!raw) return [];
  const parts = raw.match(/(?:"[^"]*"|[^,])+/g) ?? [];
  return parts.flatMap((part) => {
    const address = normaliseAddress(part);
    if (!address) return [];
    const name = part
      .replace(/<[^<>]*>/, "")
      .replace(/"/g, "")
      .trim();
    return [{ address, name: name && name !== address ? name : null }];
  });
}

/** A Message-ID without its angle brackets. */
export const cleanMessageId = (raw: string | null | undefined): string | null =>
  raw?.trim().replace(/^<|>$/g, "") || null;

const b64url = (text: string): string => Buffer.from(text, "utf8").toString("base64url");

/** A plain-text RFC 5322 message. Header values lose line breaks, so nothing can add a header. */
export function buildMime(mail: OutgoingMail, messageId: string): string {
  const one = (v: string) => v.replace(/[\r\n]+/g, " ").trim();
  const plain = one(mail.subject);
  const subject = /[^\x20-\x7e]/.test(plain)
    ? `=?UTF-8?B?${Buffer.from(plain, "utf8").toString("base64")}?=`
    : plain;
  const headers = [
    `From: ${one(mail.from)}`,
    `To: ${one(mail.to)}`,
    `Subject: ${subject}`,
    `Message-ID: <${messageId}>`,
    ...(mail.inReplyTo
      ? [`In-Reply-To: <${one(mail.inReplyTo)}>`, `References: <${one(mail.inReplyTo)}>`]
      : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(mail.text, "utf8")
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}

export function newMessageId(from: string, seed: string = `${Date.now()}${Math.random()}`): string {
  const domain = from.slice(from.lastIndexOf("@") + 1) || "mail.invalid";
  return `${createHash("sha256").update(seed).digest("hex").slice(0, 24)}@${domain}`;
}

// ---------- mock ----------

const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

/**
 * The stand-in mailbox for local, dev and stage. Granting is instant (the browser goes straight
 * back to the callback). Its mail and meetings are made from the addresses the organisation
 * already knows, plus the kinds the sync must skip, with ids that never change, so a second
 * sync adds nothing.
 */
export function mockConnector(provider: MailboxProviderKey, now: () => Date): MailboxConnector {
  const ownOf = (token: string) =>
    Buffer.from(token.replace(/^mock-access-/, ""), "base64url").toString("utf8") ||
    "me@mock-mailbox.test";
  const grant = (address: string): TokenSet => ({
    accessToken: `mock-access-${b64url(address)}`,
    refreshToken: `mock-refresh-${b64url(address)}`,
    expiresAt: new Date(now().getTime() + 3_600_000),
  });
  return {
    authorizeUrl(state, redirectUri, loginHint) {
      const u = new URL(redirectUri);
      u.searchParams.set("code", `mock_${provider}_${b64url(loginHint ?? "me@mock-mailbox.test")}`);
      u.searchParams.set("state", state);
      return u.toString();
    },
    async exchange(code) {
      const raw = code.replace(new RegExp(`^mock_${provider}_`), "");
      const address =
        normaliseAddress(Buffer.from(raw, "base64url").toString("utf8")) ?? "me@mock-mailbox.test";
      return {
        token: grant(address),
        address,
        scopes: ["mail.read", "mail.send", "calendar.read"],
      };
    },
    async refresh(refreshToken) {
      return grant(
        Buffer.from(refreshToken.replace(/^mock-refresh-/, ""), "base64url").toString("utf8"),
      );
    },
    async listMail(accessToken, window) {
      const own = ownOf(accessToken);
      const at = (minutesAgo: number) => new Date(window.until.getTime() - minutesAgo * 60_000);
      const base = { cc: [], list: false, automated: false, private: false };
      const out: MailItem[] = [];
      (window.hints ?? []).slice(0, 3).forEach((address, i) => {
        out.push({
          ...base,
          id: `mock-${short(`${own}|${address}`)}-out@mock-mailbox.test`,
          from: { address: own },
          to: [{ address }],
          subject: "Following up on our conversation",
          snippet: "Thank you for your time. Here is the summary we agreed, with the next steps.",
          body: "Thank you for your time.\n\nHere is the summary we agreed, with the next steps.",
          at: at(180 + i * 5),
        });
        out.push({
          ...base,
          id: `mock-${short(`${own}|${address}`)}-in@mock-mailbox.test`,
          from: { address },
          to: [{ address: own }],
          subject: "Re: Following up on our conversation",
          snippet: "Thanks, this looks right. Can we talk again next week about the details?",
          body: "Thanks, this looks right.\n\nCan we talk again next week about the details?",
          at: at(120 + i * 5),
        });
      });
      out.push(
        {
          ...base,
          id: `mock-${short(own)}-news@mock-mailbox.test`,
          from: { address: "digest@updates.example" },
          to: [{ address: own }],
          subject: "This week's digest",
          snippet: "Ten stories you may have missed.",
          at: at(90),
          list: true,
        },
        {
          ...base,
          id: `mock-${short(own)}-robot@mock-mailbox.test`,
          from: { address: "no-reply@billing.example" },
          to: [{ address: own }],
          subject: "Your receipt",
          snippet: "Thank you for your payment.",
          at: at(80),
        },
        {
          ...base,
          id: `mock-${short(own)}-stranger@mock-mailbox.test`,
          from: { address: "someone.new@unknown-company.example" },
          to: [{ address: own }],
          subject: "A question about your services",
          snippet: "We found you online and would like to know more.",
          at: at(70),
        },
      );
      return out.filter((m) => m.at >= window.since && m.at <= window.until);
    },
    async listMeetings(accessToken, window) {
      const own = ownOf(accessToken);
      const address = window.hints?.[0];
      if (!address) return [];
      const startsAt = new Date(window.until.getTime() - 26 * 3_600_000);
      const meeting: MeetingItem = {
        id: `mock-${short(`${own}|${address}`)}-meeting@mock-mailbox.test`,
        title: "Review meeting",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 45 * 60_000),
        organizer: { address: own },
        attendees: [{ address: own }, { address }],
        private: false,
        cancelled: false,
      };
      return meeting.endsAt >= window.since ? [meeting] : [];
    },
    async send(_accessToken, mail) {
      return { id: newMessageId(mail.from) };
    },
    async revoke() {},
  };
}

// ---------- Google ----------

const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar.readonly",
];
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

function gmailText(payload: Record<string, unknown>): string | null {
  const mime = str(payload.mimeType) ?? "";
  const data = str(rec(payload.body).data);
  if (mime === "text/plain" && data) return Buffer.from(data, "base64url").toString("utf8");
  for (const part of arr(payload.parts)) {
    const text = gmailText(rec(part));
    if (text) return text;
  }
  return null;
}

export function googleConnector(
  app: { clientId?: string; clientSecret?: string },
  http: HttpClient,
  now: () => Date,
): MailboxConnector {
  const id = app.clientId ?? "";
  const secret = app.clientSecret ?? "";
  const tokens = async (form: Record<string, string>, keep?: string): Promise<TokenSet> => {
    const body = ok(
      await http({
        method: "POST",
        url: "https://oauth2.googleapis.com/token",
        form: { client_id: id, client_secret: secret, ...form },
      }),
      "Google sign-in",
    );
    return {
      accessToken: str(body.access_token) ?? "",
      refreshToken: str(body.refresh_token) ?? keep ?? null,
      expiresAt: expiry(body.expires_in, now()),
    };
  };
  return {
    authorizeUrl(state, redirectUri, loginHint) {
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      u.search = new URLSearchParams({
        client_id: id,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: GOOGLE_SCOPES.join(" "),
        access_type: "offline",
        prompt: "consent",
        state,
        ...(loginHint ? { login_hint: loginHint } : {}),
      }).toString();
      return u.toString();
    },
    async exchange(code, redirectUri) {
      const token = await tokens({
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      });
      const profile = ok(
        await http({ method: "GET", url: `${GMAIL}/profile`, headers: bearer(token.accessToken) }),
        "Google mailbox",
      );
      const address = normaliseAddress(str(profile.emailAddress));
      if (!address) throw new IntegrationError("HTTP", "Google did not say which mailbox this is.");
      return { token, address, scopes: GOOGLE_SCOPES };
    },
    refresh: (refreshToken) =>
      tokens({ refresh_token: refreshToken, grant_type: "refresh_token" }, refreshToken),
    async listMail(accessToken, window) {
      const q = [
        `after:${Math.floor(window.since.getTime() / 1000)}`,
        `before:${Math.ceil(window.until.getTime() / 1000)}`,
        "-in:chats -in:drafts -in:spam -in:trash",
      ].join(" ");
      const ids: string[] = [];
      let page: string | null = null;
      do {
        const u = new URL(`${GMAIL}/messages`);
        u.searchParams.set("q", q);
        u.searchParams.set("maxResults", "100");
        if (page) u.searchParams.set("pageToken", page);
        const body = ok(
          await http({ method: "GET", url: u.toString(), headers: bearer(accessToken) }),
          "Google mail",
        );
        for (const m of arr(body.messages)) {
          const mid = str(rec(m).id);
          if (mid) ids.push(mid);
        }
        page = str(body.nextPageToken);
      } while (page && ids.length < SYNC_PAGE_LIMIT);
      const out: MailItem[] = [];
      for (const mid of ids.slice(0, SYNC_PAGE_LIMIT)) {
        const u = new URL(`${GMAIL}/messages/${encodeURIComponent(mid)}`);
        u.searchParams.set("format", window.fullBody ? "full" : "metadata");
        if (!window.fullBody) {
          for (const h of [
            "From",
            "To",
            "Cc",
            "Subject",
            "Message-ID",
            "List-Unsubscribe",
            "Precedence",
            "Auto-Submitted",
            "Sensitivity",
            "X-Failed-Recipients",
          ]) {
            u.searchParams.append("metadataHeaders", h);
          }
        }
        const msg = ok(
          await http({ method: "GET", url: u.toString(), headers: bearer(accessToken) }),
          "Google mail",
        );
        const payload = rec(msg.payload);
        const headers = new Map<string, string>();
        for (const h of arr(payload.headers)) {
          const name = str(rec(h).name);
          const value = str(rec(h).value);
          if (name && value) headers.set(name.toLowerCase(), value);
        }
        const from = parseAddressList(headers.get("from"))[0];
        const messageId = cleanMessageId(headers.get("message-id"));
        if (!from || !messageId) continue;
        const precedence = headers.get("precedence")?.toLowerCase() ?? "";
        const auto = headers.get("auto-submitted")?.toLowerCase() ?? "no";
        const sensitivity = headers.get("sensitivity")?.toLowerCase() ?? "";
        out.push({
          id: messageId,
          from,
          to: parseAddressList(headers.get("to")),
          cc: parseAddressList(headers.get("cc")),
          subject: headers.get("subject") ?? "",
          snippet: str(msg.snippet) ?? "",
          body: window.fullBody ? gmailText(payload) : null,
          at: new Date(Number(msg.internalDate) || now().getTime()),
          list: headers.has("list-unsubscribe"),
          automated: precedence === "bulk" || precedence === "list" || auto !== "no",
          private: sensitivity === "private" || sensitivity === "company-confidential",
          failedRecipients: parseAddressList(headers.get("x-failed-recipients")).map(
            (p) => p.address,
          ),
        });
      }
      return out;
    },
    async listMeetings(accessToken, window) {
      const u = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
      // A day earlier, so a long meeting that ended inside the window is still listed.
      u.searchParams.set("timeMin", new Date(window.since.getTime() - 86_400_000).toISOString());
      u.searchParams.set("timeMax", window.until.toISOString());
      u.searchParams.set("singleEvents", "true");
      u.searchParams.set("maxResults", String(SYNC_PAGE_LIMIT));
      const body = ok(
        await http({ method: "GET", url: u.toString(), headers: bearer(accessToken) }),
        "Google calendar",
      );
      return arr(body.items).flatMap((raw): MeetingItem[] => {
        const e = rec(raw);
        const uid = str(e.iCalUID);
        const start = str(rec(e.start).dateTime);
        const end = str(rec(e.end).dateTime);
        // All-day entries (a date, no time) are holidays and reminders, not meetings.
        if (!uid || !start || !end) return [];
        const person = (v: unknown): Person[] => {
          const address = normaliseAddress(str(rec(v).email));
          return address ? [{ address, name: str(rec(v).displayName) }] : [];
        };
        const visibility = str(e.visibility) ?? "default";
        return [
          {
            // A repeating meeting shares one UID: each occurrence is its own item.
            id: e.recurringEventId ? `${uid}#${start}` : uid,
            title: str(e.summary) ?? "",
            startsAt: new Date(start),
            endsAt: new Date(end),
            organizer: person(e.organizer)[0] ?? null,
            attendees: arr(e.attendees).flatMap(person),
            private: visibility === "private" || visibility === "confidential",
            cancelled: str(e.status) === "cancelled",
          },
        ];
      });
    },
    async send(accessToken, mail) {
      const messageId = newMessageId(mail.from);
      ok(
        await http({
          method: "POST",
          url: `${GMAIL}/messages/send`,
          headers: bearer(accessToken),
          body: { raw: b64url(buildMime(mail, messageId)) },
        }),
        "Google send",
      );
      return { id: messageId };
    },
    async revoke(token) {
      await http({
        method: "POST",
        url: "https://oauth2.googleapis.com/revoke",
        form: { token: token.refreshToken ?? token.accessToken },
      });
    },
  };
}

// ---------- Microsoft ----------

const MS_SCOPES = ["offline_access", "User.Read", "Mail.Read", "Mail.Send", "Calendars.Read"];
const MS_LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const GRAPH = "https://graph.microsoft.com/v1.0/me";

const msPerson = (v: unknown): Person[] => {
  const e = rec(rec(v).emailAddress);
  const address = normaliseAddress(str(e.address));
  return address ? [{ address, name: str(e.name) }] : [];
};
/** Graph gives UTC times without a zone when asked for UTC. */
const msDate = (v: unknown): Date | null => {
  // Graph writes seven decimal places; three are enough and every parser reads them.
  const raw = str(rec(v).dateTime)?.replace(/(\.\d{3})\d+/, "$1");
  if (!raw) return null;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function microsoftConnector(
  app: { clientId?: string; clientSecret?: string },
  http: HttpClient,
  now: () => Date,
): MailboxConnector {
  const id = app.clientId ?? "";
  const secret = app.clientSecret ?? "";
  const tokens = async (form: Record<string, string>, keep?: string): Promise<TokenSet> => {
    const body = ok(
      await http({
        method: "POST",
        url: `${MS_LOGIN}/token`,
        form: { client_id: id, client_secret: secret, scope: MS_SCOPES.join(" "), ...form },
      }),
      "Microsoft sign-in",
    );
    return {
      accessToken: str(body.access_token) ?? "",
      refreshToken: str(body.refresh_token) ?? keep ?? null,
      expiresAt: expiry(body.expires_in, now()),
    };
  };
  const utc = { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' };
  return {
    authorizeUrl(state, redirectUri, loginHint) {
      const u = new URL(`${MS_LOGIN}/authorize`);
      u.search = new URLSearchParams({
        client_id: id,
        redirect_uri: redirectUri,
        response_type: "code",
        response_mode: "query",
        scope: MS_SCOPES.join(" "),
        state,
        ...(loginHint ? { login_hint: loginHint } : {}),
      }).toString();
      return u.toString();
    },
    async exchange(code, redirectUri) {
      const token = await tokens({
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      });
      const me = ok(
        await http({
          method: "GET",
          url: `${GRAPH}?$select=mail,userPrincipalName`,
          headers: bearer(token.accessToken),
        }),
        "Microsoft mailbox",
      );
      const address = normaliseAddress(str(me.mail) ?? str(me.userPrincipalName));
      if (!address) {
        throw new IntegrationError("HTTP", "Microsoft did not say which mailbox this is.");
      }
      return { token, address, scopes: MS_SCOPES };
    },
    refresh: (refreshToken) =>
      tokens({ refresh_token: refreshToken, grant_type: "refresh_token" }, refreshToken),
    async listMail(accessToken, window) {
      const u = new URL(`${GRAPH}/messages`);
      u.searchParams.set(
        "$filter",
        `receivedDateTime ge ${window.since.toISOString()} and receivedDateTime le ${window.until.toISOString()} and isDraft eq false`,
      );
      u.searchParams.set(
        "$select",
        [
          "internetMessageId",
          "subject",
          "from",
          "toRecipients",
          "ccRecipients",
          "receivedDateTime",
          "bodyPreview",
          "sensitivity",
          "internetMessageHeaders",
          ...(window.fullBody ? ["body"] : []),
        ].join(","),
      );
      u.searchParams.set("$top", "50");
      const out: MailItem[] = [];
      let next: string | null = u.toString();
      while (next && out.length < SYNC_PAGE_LIMIT) {
        const body: Record<string, unknown> = ok(
          await http({ method: "GET", url: next, headers: { ...bearer(accessToken), ...utc } }),
          "Microsoft mail",
        );
        for (const raw of arr(body.value)) {
          const m = rec(raw);
          const from = msPerson(m.from)[0];
          const messageId = cleanMessageId(str(m.internetMessageId));
          if (!from || !messageId) continue;
          const headers = new Map<string, string>();
          for (const h of arr(m.internetMessageHeaders)) {
            const name = str(rec(h).name);
            const value = str(rec(h).value);
            if (name && value) headers.set(name.toLowerCase(), value.toLowerCase());
          }
          const precedence = headers.get("precedence") ?? "";
          const sensitivity = str(m.sensitivity) ?? "normal";
          out.push({
            id: messageId,
            from,
            to: arr(m.toRecipients).flatMap(msPerson),
            cc: arr(m.ccRecipients).flatMap(msPerson),
            subject: str(m.subject) ?? "",
            snippet: str(m.bodyPreview) ?? "",
            body: window.fullBody ? str(rec(m.body).content) : null,
            at: new Date(str(m.receivedDateTime) ?? now().toISOString()),
            list: headers.has("list-unsubscribe"),
            automated:
              precedence === "bulk" ||
              precedence === "list" ||
              (headers.get("auto-submitted") ?? "no") !== "no",
            private: sensitivity === "private" || sensitivity === "confidential",
          });
        }
        next = str(body["@odata.nextLink"]);
      }
      return out;
    },
    async listMeetings(accessToken, window) {
      const u = new URL(`${GRAPH}/calendarView`);
      u.searchParams.set(
        "startDateTime",
        new Date(window.since.getTime() - 86_400_000).toISOString(),
      );
      u.searchParams.set("endDateTime", window.until.toISOString());
      u.searchParams.set(
        "$select",
        "iCalUId,subject,start,end,attendees,organizer,sensitivity,isCancelled,isAllDay,type",
      );
      u.searchParams.set("$top", String(SYNC_PAGE_LIMIT));
      const body = ok(
        await http({
          method: "GET",
          url: u.toString(),
          headers: { ...bearer(accessToken), ...utc },
        }),
        "Microsoft calendar",
      );
      return arr(body.value).flatMap((raw): MeetingItem[] => {
        const e = rec(raw);
        const uid = str(e.iCalUId);
        const startsAt = msDate(e.start);
        const endsAt = msDate(e.end);
        if (!uid || !startsAt || !endsAt || e.isAllDay === true) return [];
        const sensitivity = str(e.sensitivity) ?? "normal";
        return [
          {
            id: str(e.type) === "occurrence" ? `${uid}#${startsAt.toISOString()}` : uid,
            title: str(e.subject) ?? "",
            startsAt,
            endsAt,
            organizer: msPerson(e.organizer)[0] ?? null,
            attendees: arr(e.attendees).flatMap(msPerson),
            private: sensitivity === "private" || sensitivity === "confidential",
            cancelled: e.isCancelled === true,
          },
        ];
      });
    },
    async send(accessToken, mail) {
      // A draft first: Graph answers with the Message-ID it gave the mail, then it is sent.
      const draft = ok(
        await http({
          method: "POST",
          url: `${GRAPH}/messages`,
          headers: bearer(accessToken),
          body: {
            subject: mail.subject,
            body: { contentType: "Text", content: mail.text },
            toRecipients: [{ emailAddress: { address: mail.to } }],
          },
        }),
        "Microsoft send",
      );
      const draftId = str(draft.id);
      if (!draftId) throw new IntegrationError("HTTP", "Microsoft send: no draft was made.");
      ok(
        await http({
          method: "POST",
          url: `${GRAPH}/messages/${encodeURIComponent(draftId)}/send`,
          headers: bearer(accessToken),
        }),
        "Microsoft send",
      );
      return { id: cleanMessageId(str(draft.internetMessageId)) ?? newMessageId(mail.from) };
    },
    // Microsoft has no call to revoke one grant; the tokens are deleted on our side.
    async revoke() {},
  };
}

/** The connector for a provider on this server. */
export function connectorFor(
  provider: MailboxProviderKey,
  s: MailboxAppSettings,
  http: HttpClient,
  now: () => Date,
): MailboxConnector {
  if (s.mode === "mock") return mockConnector(provider, now);
  return provider === "google"
    ? googleConnector(s.google, http, now)
    : microsoftConnector(s.microsoft, http, now);
}
