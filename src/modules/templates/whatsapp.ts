// templates module - WhatsApp templates for Meta. A business-initiated WhatsApp message (outside
// the 24-hour window) must use a template Meta has approved. The CRM sends through BalloAds'
// WhatsApp Business account, so a template is submitted to Meta through BalloAds and its review
// status read back. The conversion and Meta's rules are pure; the calls are below them.

import { TemplateChannel } from "@prisma/client";

import type { WaButton } from "./types";

export const WA_LIMITS = { body: 1024, header: 60, footer: 60, buttons: 3 } as const;
/** Meta's template paths on the BalloAds API. */
export const WA_TEMPLATE_PATH = "/v1/messaging/whatsapp/templates";

export type MetaTemplate = {
  name: string;
  category: "UTILITY" | "MARKETING";
  language: string;
  components: (
    | { type: "HEADER"; format: "TEXT"; text: string }
    | { type: "BODY"; text: string; example?: { body_text: string[][] } }
    | { type: "FOOTER"; text: string }
    | {
        type: "BUTTONS";
        buttons: (
          { type: "QUICK_REPLY"; text: string } | { type: "URL"; text: string; url: string }
        )[];
      }
  )[];
  /** The CRM field behind each {{n}}, in order: {{1}} is variables[0]. */
  variables: string[];
};

/** Meta names are lower case letters, digits and underscores. */
export function waNameFor(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "template"
  );
}

const FIELD = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Our {{field}} placeholders as Meta's numbered {{1}}, {{2}}, with the field behind each. */
export function numberVariables(
  text: string,
  known: string[] = [],
): { text: string; variables: string[] } {
  const variables = [...known];
  const out = text.replace(FIELD, (_, key: string) => {
    let i = variables.indexOf(key);
    if (i === -1) i = variables.push(key) - 1;
    return `{{${i + 1}}}`;
  });
  return { text: out, variables };
}

const EXAMPLE: Record<string, string> = {
  contact_first_name: "Ruth",
  company: "Kafue Foods",
  owner_name: "Natasha",
  sender_name: "Natasha",
  product: "Managed Wi-Fi",
  deal_amount: "K120,000",
  meeting_link: "https://example.com/book",
  deal_name: "Head office fibre",
  renewal_date: "30 Jan 2027",
};

export type WaTemplateInput = {
  name: string;
  waName: string | null;
  waCategory: string | null;
  language: string;
  body: string;
  waHeader: string | null;
  waFooter: string | null;
  waButtons: WaButton[] | null;
};

/** What Meta would refuse, in plain words; empty when it can be submitted. */
export function waProblems(t: WaTemplateInput): string[] {
  const p: string[] = [];
  const body = t.body.trim();
  if (!body) p.push("Write the message.");
  if (body.length > WA_LIMITS.body) p.push(`Keep the message under ${WA_LIMITS.body} characters.`);
  if (/^\{\{/.test(body) || /\}\}[.!?]?$/.test(body))
    p.push("Meta refuses a message that starts or ends with a field: add words around it.");
  if (/\{\{[^}]*\}\}\s*\{\{/.test(body))
    p.push("Put words between two fields that sit side by side.");
  if ((t.waHeader ?? "").length > WA_LIMITS.header) p.push("Keep the header under 60 characters.");
  if ((t.waFooter ?? "").length > WA_LIMITS.footer) p.push("Keep the footer under 60 characters.");
  if (/\{\{/.test(t.waFooter ?? "")) p.push("The footer cannot have a field.");
  if ((t.waButtons ?? []).length > WA_LIMITS.buttons) p.push("Up to three buttons.");
  for (const b of t.waButtons ?? [])
    if (b.type === "URL" && !/^https:\/\//.test(b.url ?? ""))
      p.push(`Give "${b.text}" a link starting https://.`);
  if (!t.waCategory) p.push("Pick a category: Utility (about an existing service) or Marketing.");
  return p;
}

/** The template in Meta's shape, with example values for each variable. */
export function toMetaTemplate(t: WaTemplateInput): MetaTemplate {
  const header = t.waHeader?.trim() ? numberVariables(t.waHeader.trim()) : null;
  const body = numberVariables(t.body.trim(), header?.variables ?? []);
  const bodyVars = body.variables.slice(header?.variables.length ?? 0);
  const components: MetaTemplate["components"] = [];
  if (header) components.push({ type: "HEADER", format: "TEXT", text: header.text });
  components.push({
    type: "BODY",
    text: body.text,
    ...(bodyVars.length ? { example: { body_text: [bodyVars.map((v) => EXAMPLE[v] ?? v)] } } : {}),
  });
  if (t.waFooter?.trim()) components.push({ type: "FOOTER", text: t.waFooter.trim() });
  if (t.waButtons?.length)
    components.push({
      type: "BUTTONS",
      buttons: t.waButtons.map((b) =>
        b.type === "URL"
          ? { type: "URL", text: b.text, url: b.url ?? "" }
          : { type: "QUICK_REPLY", text: b.text },
      ),
    });
  return {
    name: t.waName || waNameFor(t.name),
    category: t.waCategory === "MARKETING" ? "MARKETING" : "UTILITY",
    // Meta has no Bemba or Nyanja: those templates are filed under English.
    language: "en",
    components,
    variables: body.variables,
  };
}

export type MetaStatus = {
  name: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reason: string | null;
};

/** Reads BalloAds' list of templates, in whichever of the usual shapes it answers. */
export function parseTemplateList(body: unknown): MetaStatus[] {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === "object"
      ? ((body as { data?: unknown; templates?: unknown }).data ??
        (body as { templates?: unknown }).templates)
      : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const o = x as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name : null;
    const raw = String(o.status ?? "").toUpperCase();
    const status =
      raw === "APPROVED" ? "APPROVED" : raw === "REJECTED" ? "REJECTED" : raw ? "PENDING" : null;
    if (!name || !status) return [];
    const reason =
      typeof o.rejected_reason === "string"
        ? o.rejected_reason
        : typeof o.reason === "string"
          ? o.reason
          : null;
    return [{ name, status, reason: status === "REJECTED" ? reason : null }];
  });
}

export const isWhatsApp = (c: TemplateChannel) => c === TemplateChannel.WHATSAPP;
