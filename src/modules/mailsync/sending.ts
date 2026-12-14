// mailsync module - sending from a user's own mailbox (E14-10): pure rules, no I/O.
// Unit tests: `sending.test.ts`. The limits per user, what a bounce is, and what a sending
// domain's SPF, DKIM and DMARC records say.

import type { MailboxProvider } from "@prisma/client";

import { PUBLIC_MAIL_DOMAINS, domainOf, normaliseAddress, type MailItem } from "./service";

// ---------- Limits ----------

/**
 * How many emails one user may send from their mailbox through the CRM, per hour and per day.
 * Set well under what the providers allow an ordinary mailbox, so a sequence never gets a
 * person's own address limited or flagged.
 */
export const SEND_LIMITS: Record<MailboxProvider, { hour: number; day: number }> = {
  GOOGLE: { hour: 60, day: 400 },
  MICROSOFT: { hour: 60, day: 300 },
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type Throttle =
  { ok: true } | { ok: false; window: "hour" | "day"; limit: number; retryAt: Date };

/**
 * Whether one more email may go now, given when the user's earlier ones went. When it may not,
 * `retryAt` is when the oldest send in the full window drops out of it.
 */
export function throttle(sentAt: readonly Date[], provider: MailboxProvider, now: Date): Throttle {
  const limits = SEND_LIMITS[provider];
  const times = sentAt.map((d) => d.getTime()).sort((a, b) => a - b);
  const within = (ms: number) => times.filter((t) => t > now.getTime() - ms);
  const day = within(DAY_MS);
  if (day.length >= limits.day) {
    return {
      ok: false,
      window: "day",
      limit: limits.day,
      retryAt: new Date(day[day.length - limits.day]! + DAY_MS),
    };
  }
  const hour = within(HOUR_MS);
  if (hour.length >= limits.hour) {
    return {
      ok: false,
      window: "hour",
      limit: limits.hour,
      retryAt: new Date(hour[hour.length - limits.hour]! + HOUR_MS),
    };
  }
  return { ok: true };
}

export function throttleText(t: Extract<Throttle, { ok: false }>, time: string): string {
  return t.window === "hour"
    ? `You have sent ${t.limit} emails from your mailbox in the last hour, the most allowed. Try again after ${time}.`
    : `You have sent ${t.limit} emails from your mailbox in the last 24 hours, the most allowed. Try again after ${time}.`;
}

// ---------- Bounces ----------

const BOUNCE_SENDER = /^(mailer[-_.]?daemon|postmaster)$/;
const BOUNCE_SUBJECT =
  /(undeliver|delivery status notification|delivery (has )?fail|failure notice|returned mail|mail delivery (failed|subsystem)|could ?n[o']t be delivered|address not found)/i;
/** The address will never work: the user or the domain does not exist, or refuses for good. */
const HARD =
  /(\b5\.\d{1,3}\.\d{1,3}\b|\b55\d\b|user unknown|unknown user|no such (user|mailbox|address|recipient)|does ?n[o']t exist|address (not found|rejected)|invalid (recipient|address|mailbox)|recipient (not found|rejected)|account (is )?(disabled|does not exist)|domain not found|couldn'?t be found)/i;

export type Bounce = { address: string | null; hard: boolean };

/**
 * What a returned-mail notice says, or null when the mail is not one. `hard` is a permanent
 * failure (the address does not exist); a full mailbox or a delay is not.
 */
export function bounceOf(
  mail: Pick<MailItem, "from" | "to" | "subject" | "snippet" | "body" | "failedRecipients">,
): Bounce | null {
  const from = normaliseAddress(mail.from.address);
  if (!from) return null;
  const local = from.slice(0, from.lastIndexOf("@"));
  if (!BOUNCE_SENDER.test(local) || !BOUNCE_SUBJECT.test(mail.subject)) return null;
  const text = `${mail.subject} ${mail.snippet} ${mail.body ?? ""}`;
  const mine = new Set(mail.to.map((p) => normaliseAddress(p.address)));
  const named =
    (mail.failedRecipients ?? []).map((a) => normaliseAddress(a)).find(Boolean) ??
    (text.match(/[^\s<>()"',;:]+@[^\s<>()"',;:]+\.[a-z]{2,}/gi) ?? [])
      .map((a) => normaliseAddress(a.replace(/[.]+$/, "")))
      .find((a) => a && a !== from && !mine.has(a) && !BOUNCE_SENDER.test(a.split("@")[0]!)) ??
    null;
  return { address: named, hard: HARD.test(text) };
}

/** Whether an address is the one that bounced on its record. */
export function isBounced(
  email: string | null | undefined,
  emailInvalid: string | null | undefined,
): boolean {
  const a = normaliseAddress(email);
  return !!a && a === normaliseAddress(emailInvalid);
}

export const BOUNCED_TEXT =
  "An email to this address came back as undeliverable. Correct the address on the record, then send again.";

// ---------- Sender checks ----------

export type CheckState = "ok" | "warn" | "missing" | "unknown";
export type Check = { state: CheckState; detail: string; fix: string | null };

const SPF_INCLUDE: Record<MailboxProvider, string> = {
  GOOGLE: "_spf.google.com",
  MICROSOFT: "spf.protection.outlook.com",
};
export const PROVIDER_NAME: Record<MailboxProvider, string> = {
  GOOGLE: "Google",
  MICROSOFT: "Microsoft",
};
/** Where each provider publishes a domain's DKIM key by default. */
export const DKIM_SELECTORS: Record<MailboxProvider, readonly string[]> = {
  GOOGLE: ["google"],
  MICROSOFT: ["selector1", "selector2"],
};

/** `null` means the lookup itself failed, so nothing can be said. */
export type Records = readonly string[] | null;

export function checkSpf(records: Records, provider: MailboxProvider): Check {
  if (records === null) return { state: "unknown", detail: "The lookup failed.", fix: null };
  const spf = records.filter((r) => /^v=spf1(\s|$)/i.test(r.trim()));
  const include = SPF_INCLUDE[provider];
  if (spf.length === 0) {
    return {
      state: "missing",
      detail: "No SPF record.",
      fix: `Add a TXT record on the domain: v=spf1 include:${include} ~all`,
    };
  }
  if (spf.length > 1) {
    return {
      state: "warn",
      detail: "More than one SPF record, so receivers ignore them all.",
      fix: "Merge them into one TXT record that starts with v=spf1.",
    };
  }
  if (!spf[0]!.toLowerCase().includes(`include:${include}`)) {
    return {
      state: "warn",
      detail: `SPF does not name ${PROVIDER_NAME[provider]}.`,
      fix: `Add include:${include} to the SPF record, before the final "all".`,
    };
  }
  if (/\+all\b/i.test(spf[0]!)) {
    return {
      state: "warn",
      detail: 'SPF ends in "+all", which lets anyone send as this domain.',
      fix: 'End the record with "~all" or "-all".',
    };
  }
  return { state: "ok", detail: `SPF names ${PROVIDER_NAME[provider]}.`, fix: null };
}

export function checkDkim(records: Records, provider: MailboxProvider): Check {
  if (records === null) return { state: "unknown", detail: "The lookup failed.", fix: null };
  const found = records.some((r) => /(^|;)\s*(v=dkim1|k=rsa|p=[a-z0-9+/]{20,})/i.test(r.trim()));
  if (found) return { state: "ok", detail: "A DKIM key is published.", fix: null };
  return {
    state: "missing",
    detail: `No DKIM key under ${PROVIDER_NAME[provider]}'s usual name.`,
    fix:
      provider === "GOOGLE"
        ? "In Google Workspace Admin, under Gmail, Authenticate email, generate a key and add the TXT record it shows. A custom selector is not checked here."
        : "In Microsoft 365 Defender, under Email authentication, DKIM, enable signing for the domain and add the two CNAME records it shows.",
  };
}

export function checkDmarc(records: Records): Check {
  if (records === null) return { state: "unknown", detail: "The lookup failed.", fix: null };
  const dmarc = records.find((r) => /^v=dmarc1(\s|;|$)/i.test(r.trim()));
  if (!dmarc) {
    return {
      state: "missing",
      detail: "No DMARC record.",
      fix: "Add a TXT record at _dmarc on the domain: v=DMARC1; p=quarantine; rua=mailto:<an address you read>",
    };
  }
  const policy = /(?:^|;)\s*p=([a-z]+)/i.exec(dmarc)?.[1]?.toLowerCase();
  if (policy === "none" || !policy) {
    return {
      state: "warn",
      detail: 'DMARC is set to "none": receivers are told to do nothing with mail that fails.',
      fix: "Once SPF and DKIM pass, change p=none to p=quarantine.",
    };
  }
  return { state: "ok", detail: `DMARC asks receivers to ${policy} mail that fails.`, fix: null };
}

export type DomainReport = {
  domain: string;
  provider: MailboxProvider;
  /** A public mail domain (gmail.com): its owner runs these, there is nothing to set. */
  managed: boolean;
  spf: Check;
  dkim: Check;
  dmarc: Check;
};

const MANAGED: Check = { state: "ok", detail: "Run by the mail provider.", fix: null };

export function domainReport(
  domain: string,
  provider: MailboxProvider,
  records: { spf: Records; dkim: Records; dmarc: Records },
): DomainReport {
  if (PUBLIC_MAIL_DOMAINS.has(domain)) {
    return { domain, provider, managed: true, spf: MANAGED, dkim: MANAGED, dmarc: MANAGED };
  }
  return {
    domain,
    provider,
    managed: false,
    spf: checkSpf(records.spf, provider),
    dkim: checkDkim(records.dkim, provider),
    dmarc: checkDmarc(records.dmarc),
  };
}

/** The sending domains of a set of mailboxes, one row per domain (the first provider seen). */
export function sendingDomains(
  mailboxes: readonly { address: string; provider: MailboxProvider }[],
): { domain: string; provider: MailboxProvider }[] {
  const seen = new Map<string, MailboxProvider>();
  for (const m of mailboxes) {
    const a = normaliseAddress(m.address);
    if (a && !seen.has(domainOf(a))) seen.set(domainOf(a), m.provider);
  }
  return [...seen]
    .map(([domain, provider]) => ({ domain, provider }))
    .sort((a, b) => a.domain.localeCompare(b.domain));
}
