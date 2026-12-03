// contracts module - the designed contract emails, sent through BalloAds.
//
// Each email is HTML with BalloAds `@token` placeholders. We send the HTML with its variables and
// ask BalloAds to keep it as an email template ("BalloCRM - <name>"), so the team can open and
// restyle it in the BalloAds template designer. When an organisation has picked a BalloAds
// template for a kind (Settings, Contracts), that template id is sent instead, with the same
// variables. Pure: no I/O. The mock adapter accepts the same request.

import type { OutboundEmail } from "@/modules/integrations/types";

export const CONTRACT_EMAIL_KINDS = [
  "signRequest",
  "reminder",
  "signedCopy",
  "voided",
  "renewalDue",
] as const;
export type ContractEmailKind = (typeof CONTRACT_EMAIL_KINDS)[number];

/** Organisation setting: BalloAds template id per kind (numbers as strings). */
export type ContractEmailTemplates = Partial<Record<ContractEmailKind, string>>;

/** The variables each kind fills; a BalloAds template for that kind can use any of them. */
export const CONTRACT_EMAIL_INFO: Record<
  ContractEmailKind,
  { label: string; to: string; templateName: string; variables: readonly string[] }
> = {
  signRequest: {
    label: "Signing request",
    to: "Each signer, in turn",
    templateName: "BalloCRM - Contract signing request",
    variables: [
      "recipientName",
      "orgName",
      "contractTitle",
      "accountName",
      "actionUrl",
      "expiresOn",
    ],
  },
  reminder: {
    label: "Signing reminder",
    to: "A signer who hasn't signed after 3 days",
    templateName: "BalloCRM - Contract signing reminder",
    variables: [
      "recipientName",
      "orgName",
      "contractTitle",
      "accountName",
      "actionUrl",
      "expiresOn",
    ],
  },
  signedCopy: {
    label: "Signed copy",
    to: "Every signer, once all have signed",
    templateName: "BalloCRM - Signed contract copy",
    variables: ["recipientName", "orgName", "contractTitle", "accountName", "actionUrl"],
  },
  voided: {
    label: "Contract cancelled",
    to: "Signers who haven't signed",
    templateName: "BalloCRM - Contract cancelled",
    variables: ["recipientName", "orgName", "contractTitle", "accountName", "reason"],
  },
  renewalDue: {
    label: "Renewal coming up",
    to: "The account owner, at 90, 60 and 30 days",
    templateName: "BalloCRM - Contract renewal reminder",
    variables: [
      "recipientName",
      "orgName",
      "contractTitle",
      "accountName",
      "actionUrl",
      "endsOn",
      "daysLeft",
    ],
  },
};

const SUBJECT: Record<ContractEmailKind, (v: Record<string, string>) => string> = {
  signRequest: (v) => `Please sign: ${v.contractTitle}`,
  reminder: (v) => `Reminder: ${v.contractTitle} is waiting for your signature`,
  signedCopy: (v) => `Signed: ${v.contractTitle}`,
  voided: (v) => `Cancelled: ${v.contractTitle}`,
  renewalDue: (v) => `${v.contractTitle} ends in ${v.daysLeft} days`,
};

/** Values go into HTML as-is on the BalloAds side, so they are escaped here. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/@/g, "&#64;");
}

type Body = { eyebrow: string; headline: string; intro: string; button?: string; note: string };

const BODY: Record<ContractEmailKind, Body> = {
  signRequest: {
    eyebrow: "Signature requested",
    headline: "@contractTitle",
    intro:
      "Hello @recipientName, @orgName has sent you this contract for @accountName to read and sign. It takes about two minutes and works on your phone.",
    button: "Review and sign",
    note: "The link is personal to you and works once, until @expiresOn. If you weren't expecting this, you can ignore it.",
  },
  reminder: {
    eyebrow: "Friendly reminder",
    headline: "@contractTitle is waiting for you",
    intro:
      "Hello @recipientName, a quick reminder that @orgName is waiting for your signature on this contract for @accountName.",
    button: "Review and sign",
    note: "Your link works until @expiresOn. Ask @orgName for a new one if it has run out.",
  },
  signedCopy: {
    eyebrow: "Signed by everyone",
    headline: "@contractTitle",
    intro:
      "Hello @recipientName, every party has signed this contract for @accountName. Keep the signed PDF for your records: it carries each signature with its time.",
    button: "Download the signed PDF",
    note: "Sent by @orgName through BalloCRM.",
  },
  voided: {
    eyebrow: "Contract cancelled",
    headline: "@contractTitle",
    intro:
      "Hello @recipientName, @orgName has cancelled this contract for @accountName, so it no longer needs your signature. Your signing link has stopped working.",
    note: "Reason given: @reason",
  },
  renewalDue: {
    eyebrow: "Renewal coming up",
    headline: "@contractTitle ends in @daysLeft days",
    intro:
      "Hello @recipientName, the contract with @accountName ends on @endsOn. Now is a good time to start the renewal conversation.",
    button: "Open the contract",
    note: "You get this at 90, 60 and 30 days before a contract ends.",
  },
};

/**
 * The designed email for a kind, with `@tokens` left in for BalloAds. Table layout and inline
 * styles so it holds up in Outlook and Gmail; the kit's ink, stone and lime.
 */
export function contractEmailHtml(kind: ContractEmailKind): string {
  const b = BODY[kind];
  const button = b.button
    ? `<tr><td style="padding:8px 40px 8px 40px;">
<a href="@actionUrl" style="display:inline-block;background:#c6f25a;color:#0d0d0d;font-weight:700;font-size:15px;text-decoration:none;padding:14px 26px;border-radius:999px;">${b.button} &rarr;</a>
</td></tr>`
    : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>@contractTitle</title></head>
<body style="margin:0;padding:0;background:#efede6;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#efede6;padding:32px 12px;font-family:Urbanist,'Segoe UI',Helvetica,Arial,sans-serif;color:#141412;">
<tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:28px;overflow:hidden;">
<tr><td style="background:#141412;padding:28px 40px;">
<p style="margin:0;color:#c6f25a;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">${b.eyebrow}</p>
<h1 style="margin:8px 0 0 0;color:#ffffff;font-size:24px;line-height:1.25;font-weight:700;">${b.headline}</h1>
<p style="margin:6px 0 0 0;color:#a3a095;font-size:14px;">@accountName</p>
</td></tr>
<tr><td style="padding:28px 40px 12px 40px;font-size:16px;line-height:1.55;">${b.intro}</td></tr>
${button}
<tr><td style="padding:16px 40px 32px 40px;font-size:13px;line-height:1.5;color:#6f6b62;">${b.note}</td></tr>
<tr><td style="border-top:1px solid #e7e4dc;padding:18px 40px;font-size:12px;color:#6f6b62;">@orgName &middot; sent with BalloCRM</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/** The variables for one email, escaped for HTML. Unknown ones are left out. */
export function contractEmailVariables(
  kind: ContractEmailKind,
  values: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    CONTRACT_EMAIL_INFO[kind].variables.map((k) => [k, escapeHtml(values[k] ?? "")]),
  );
}

/** A plain-text copy with the tokens filled, for logs and tests. */
export function fillTokens(html: string, vars: Record<string, string>): string {
  let out = html;
  for (const k of Object.keys(vars).sort((a, b) => b.length - a.length)) {
    out = out.split(`@${k}`).join(vars[k]!);
  }
  return out;
}

/**
 * The email to send: the organisation's BalloAds template when one is set for this kind,
 * otherwise our designed HTML, saved in BalloAds as a template the team can restyle.
 */
export function buildContractEmail(
  kind: ContractEmailKind,
  to: string,
  values: Record<string, string>,
  templates: ContractEmailTemplates | null | undefined,
): OutboundEmail {
  const variables = contractEmailVariables(kind, values);
  const subject = SUBJECT[kind](values);
  const templateId = templates?.[kind]?.trim();
  if (templateId) return { to, subject, templateId, variables };
  return {
    to,
    subject,
    html: contractEmailHtml(kind),
    variables,
    saveAsTemplateName: CONTRACT_EMAIL_INFO[kind].templateName,
  };
}

/** Reads the organisation setting, keeping only known kinds with numeric ids. */
export function parseEmailTemplates(json: unknown): ContractEmailTemplates {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  const out: ContractEmailTemplates = {};
  for (const kind of CONTRACT_EMAIL_KINDS) {
    const v = (json as Record<string, unknown>)[kind];
    if (typeof v === "string" && /^\d{1,10}$/.test(v.trim())) out[kind] = v.trim();
    else if (typeof v === "number" && Number.isInteger(v) && v > 0) out[kind] = String(v);
  }
  return out;
}
