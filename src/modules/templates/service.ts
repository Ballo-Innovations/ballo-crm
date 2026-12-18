// templates module - message templates with merge fields (E14-04). Pure rules: the merge
// fields table, merging a template for one record, what blocks a send, SMS parts, and which
// templates a composer offers. No database and no clock in here.

import { TemplateChannel } from "@prisma/client";

import { DEFAULT_CURRENCY, formatMoney } from "@/lib/money";
import { B2B_NOUNS } from "@/modules/industry/packs";
import { organisationFieldWord, word } from "@/modules/industry/service";
import type { NounKey, Vocabulary } from "@/modules/industry/types";
import {
  DEFAULT_STYLE,
  emailHtml,
  newId,
  type Block,
  type BlockType,
  type EmailStyle,
} from "@/modules/studio/service";

/** Every merge field a template may use. The editor lists these; nothing else is accepted. */
export const MERGE_FIELDS = [
  { key: "contact_first_name", label: "Contact first name", example: "Ruth" },
  { key: "company", label: "Company", example: "Kafue Foods" },
  { key: "owner_name", label: "Owner name", example: "Mutale Bwalya" },
  { key: "product", label: "Product", example: "Dedicated Fibre" },
  { key: "deal_amount", label: "Deal amount", example: "K120,000" },
  { key: "meeting_link", label: "Meeting link", example: "https://meet.example/ruth" },
  { key: "sender_name", label: "Your name", example: "Natasha Mwanza" },
  { key: "deal_name", label: "Deal name", example: "Head office fibre" },
  { key: "renewal_date", label: "Renewal date", example: "30 Jan 2027" },
] as const;

export type MergeFieldKey = (typeof MERGE_FIELDS)[number]["key"];

/** What is known about the record a template is merged for. Blank or absent means no value. */
export type MergeContext = {
  contactFirstName?: string | null;
  company?: string | null;
  ownerName?: string | null;
  product?: string | null;
  /** Minor units of `currency`; shown in it (E12-16). */
  dealAmount?: number | null;
  /** The organisation's currency; kwacha when left out. */
  currency?: string;
  meetingLink?: string | null;
  senderName?: string | null;
  dealName?: string | null;
  renewalDate?: string | null;
};

const VALUE: Record<MergeFieldKey, (c: MergeContext) => string | null> = {
  contact_first_name: (c) => text(c.contactFirstName),
  company: (c) => text(c.company),
  owner_name: (c) => text(c.ownerName),
  product: (c) => text(c.product),
  deal_amount: (c) =>
    typeof c.dealAmount === "number"
      ? formatMoney(c.dealAmount, c.currency ?? DEFAULT_CURRENCY)
      : null,
  meeting_link: (c) => text(c.meetingLink),
  sender_name: (c) => text(c.senderName),
  deal_name: (c) => text(c.dealName),
  renewal_date: (c) => text(c.renewalDate),
};

function text(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

const KEYS = MERGE_FIELDS.map((f) => f.key) as readonly string[];
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function isMergeField(key: string): key is MergeFieldKey {
  return KEYS.includes(key);
}

export function fieldLabel(key: MergeFieldKey): string {
  return MERGE_FIELDS.find((f) => f.key === key)!.label;
}

/** How a field is written in a template: {{company}}. */
export function fieldToken(key: MergeFieldKey): string {
  return `{{${key}}}`;
}

/** Every {{...}} in the text, as written between the braces, each once, in order of use. */
export function placeholdersIn(value: string): string[] {
  const found: string[] = [];
  for (const m of value.matchAll(PLACEHOLDER)) {
    const key = (m[1] ?? "").toLowerCase();
    if (!found.includes(key)) found.push(key);
  }
  return found;
}

/** Placeholders that are not in the table: a template with one is refused when saved. */
export function unknownPlaceholders(value: string): string[] {
  return placeholdersIn(value).filter((k) => !isMergeField(k));
}

export type Merged = { text: string; missing: MergeFieldKey[] };

/**
 * Fills a template for one record. A field with a value is replaced; a field with none stays in
 * the text as its placeholder and is listed in `missing`, in the table's order, so the composer
 * can name it and hold the send until the rep fills it in.
 */
export function mergeTemplate(template: string, context: MergeContext): Merged {
  const missing = new Set<MergeFieldKey>();
  const merged = template.replace(PLACEHOLDER, (whole, raw: string) => {
    const key = raw.toLowerCase();
    if (!isMergeField(key)) return whole;
    const value = VALUE[key](context);
    if (value === null) {
      missing.add(key);
      return fieldToken(key);
    }
    return value;
  });
  return { text: merged, missing: MERGE_FIELDS.map((f) => f.key).filter((k) => missing.has(k)) };
}

/**
 * Why a message cannot go out as it stands, or null when it can: any placeholder still in the
 * text blocks the send and is named. A raw placeholder never reaches a customer.
 */
export function unfilledFieldsError(message: string): string | null {
  const left = placeholdersIn(message);
  if (!left.length) return null;
  const names = left.map((k) => (isMergeField(k) ? fieldLabel(k) : `{{${k}}}`));
  return `Fill in ${listOf(names)} before sending.`;
}

function listOf(names: string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// The GSM 03.38 basic set; anything outside it makes the whole SMS Unicode (shorter parts).
const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
/** These count as two characters in a GSM message. */
const GSM_EXTENDED = "^{}\\[~]|€";

export type SmsSize = { characters: number; segments: number; unicode: boolean };

/** How many SMS parts a text takes: 160 then 153 a part in GSM, 70 then 67 in Unicode. */
export function smsSize(message: string): SmsSize {
  const chars = [...message];
  const unicode = chars.some((c) => !GSM_BASIC.includes(c) && !GSM_EXTENDED.includes(c));
  if (unicode) {
    const units = message.length;
    return { characters: units, segments: parts(units, 70, 67), unicode };
  }
  const units = chars.reduce((n, c) => n + (GSM_EXTENDED.includes(c) ? 2 : 1), 0);
  return { characters: units, segments: parts(units, 160, 153), unicode };
}

function parts(units: number, single: number, multi: number): number {
  if (units === 0) return 0;
  return units <= single ? 1 : Math.ceil(units / multi);
}

/** "2 SMS parts" for the editor and the composer. */
export function smsSizeLabel(message: string): string {
  const { characters, segments } = smsSize(message);
  return `${characters} ${characters === 1 ? "character" : "characters"}, ${segments} SMS ${
    segments === 1 ? "part" : "parts"
  }`;
}

type Offered = { name: string; channel: TemplateChannel; stageKey: string | null; active: boolean };

/**
 * The templates a composer offers: switched on, for this channel, and either for any stage or
 * for the record's stage. The stage's own templates come first, then by name.
 */
export function templatesFor<T extends Offered>(
  templates: readonly T[],
  want: { channel: TemplateChannel; stageKey?: string | null },
): T[] {
  return templates
    .filter(
      (t) =>
        t.active &&
        t.channel === want.channel &&
        (t.stageKey === null || t.stageKey === (want.stageKey ?? null)),
    )
    .sort(
      (a, b) =>
        Number(b.stageKey !== null) - Number(a.stageKey !== null) || a.name.localeCompare(b.name),
    );
}

export type StarterTemplate = {
  name: string;
  channel: TemplateChannel;
  subject: string | null;
  body: string;
};

/**
 * Three to start with on each channel. Offered on the empty state and seeded for demos. Names are
 * unique per channel, so the channel is not written into them.
 */
export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    name: "First hello",
    channel: TemplateChannel.SMS,
    subject: null,
    body: "Hi {{contact_first_name}}, this is {{owner_name}}. Thanks for your interest. When is a good time for a short call about {{company}}?",
  },
  {
    name: "Follow up",
    channel: TemplateChannel.SMS,
    subject: null,
    body: "Hi {{contact_first_name}}, following up on my last message. Is this still on your list for {{company}}? Happy to call when it suits you. {{owner_name}}",
  },
  {
    name: "Quote sent",
    channel: TemplateChannel.SMS,
    subject: null,
    body: "Hi {{contact_first_name}}, I have sent the {{product}} quote for {{company}}: {{deal_amount}}. Any questions, call me. {{owner_name}}",
  },
  {
    name: "Introduction",
    channel: TemplateChannel.EMAIL,
    subject: "A quick introduction for {{company}}",
    body: "Hello {{contact_first_name}},\n\nThank you for getting in touch. I look after {{company}} and would like to understand what you need before I suggest anything.\n\nCould we speak for 15 minutes this week?\n\nKind regards,\n{{owner_name}}",
  },
  {
    name: "Proposal follow up",
    channel: TemplateChannel.EMAIL,
    subject: "Your {{product}} proposal",
    body: "Hello {{contact_first_name}},\n\nI am following up on the {{product}} proposal for {{company}}, at {{deal_amount}}.\n\nIs there anything you would like changed, or anyone else who should see it?\n\nKind regards,\n{{owner_name}}",
  },
  {
    name: "Book a meeting",
    channel: TemplateChannel.EMAIL,
    subject: "A time to talk, {{contact_first_name}}?",
    body: "Hello {{contact_first_name}},\n\nIt would be good to walk you through the options for {{company}}. You can pick a time that suits you here: {{meeting_link}}\n\nKind regards,\n{{owner_name}}",
  },
  {
    name: "First hello",
    channel: TemplateChannel.WHATSAPP,
    subject: null,
    body: "Hello {{contact_first_name}}, {{owner_name}} here. Thanks for reaching out about {{company}}. What would you like to know first?",
  },
  {
    name: "Follow up",
    channel: TemplateChannel.WHATSAPP,
    subject: null,
    body: "Hello {{contact_first_name}}, just checking in on my last message. Shall I call you, or is WhatsApp easier?",
  },
  {
    name: "Quote sent",
    channel: TemplateChannel.WHATSAPP,
    subject: null,
    body: "Hello {{contact_first_name}}, the {{product}} quote for {{company}} is with you: {{deal_amount}}. Tell me if anything needs changing.",
  },
];

// ---------- Names: unique per channel ----------

const CHANNEL_PREFIX = /^\s*(sms|e-?mail|whatsapp)\s*:\s*/i;
const CHANNEL_SUFFIX = /\s*\((sms|e-?mail|whatsapp)\)\s*$/i;

/**
 * A template name without the channel typed into it ("SMS: first hello" or "Upcoming renewals
 * (Email)" read "First hello" and "Upcoming renewals"). Names are unique per channel now, so the
 * channel shows on its own. Older rows keep their names; this is how they are matched.
 */
export function withoutChannel(name: string): string {
  const bare = name.replace(CHANNEL_PREFIX, "").replace(CHANNEL_SUFFIX, "").trim();
  if (!bare) return name.trim();
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/** What makes two templates the same one when a set is added again: channel and bare name. */
export function templateKey(channel: TemplateChannel, name: string): string {
  return `${channel}:${withoutChannel(name).toLowerCase()}`;
}

const NAME_MAX = 80;

/** "First hello (copy)", then "(copy 2)" and on, free on its channel and within 80 characters. */
export function copyName(name: string, taken: readonly string[]): string {
  const have = new Set(taken.map((t) => t.trim().toLowerCase()));
  const base = name.replace(/\s*\(copy(?: \d+)?\)\s*$/i, "").trim();
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? " (copy)" : ` (copy ${n})`;
    const candidate = `${base.slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!have.has(candidate.toLowerCase())) return candidate;
  }
}

// ---------- Fields in the organisation's words ----------

/** The merge fields as people read them, in the organisation's words: never {{codes}}. */
export function mergeFieldLabels(v: Vocabulary): Record<MergeFieldKey, string> {
  const deal = word(v, "deal");
  return {
    contact_first_name: "First name",
    company: organisationFieldWord(v),
    owner_name: "Owner name",
    product: word(v, "product"),
    deal_amount: `${deal} amount`,
    meeting_link: "Meeting link",
    sender_name: "Your name",
    deal_name: `${deal} name`,
    renewal_date: "Renewal date",
  };
}

export type FieldLabels = Record<MergeFieldKey, string>;

/** Text and fields in order, for drawing a field as a chip. An unknown {{x}} stays text. */
export type TextPart = { kind: "text"; text: string } | { kind: "field"; key: MergeFieldKey };

export function textParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    const key = (m[1] ?? "").toLowerCase();
    if (!isMergeField(key)) continue;
    if (m.index > at) out.push({ kind: "text", text: text.slice(at, m.index) });
    out.push({ kind: "field", key });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

/** A message filled in for one record: a field with a value, or one the record lacks. */
export type FilledPart =
  | { kind: "text"; text: string }
  | { kind: "value"; key: MergeFieldKey; text: string }
  | { kind: "missing"; key: MergeFieldKey };

export function filledParts(text: string, context: MergeContext): FilledPart[] {
  return textParts(text).map((p) => {
    if (p.kind === "text") return p;
    const value = VALUE[p.key](context);
    return value === null
      ? { kind: "missing", key: p.key }
      : { kind: "value", key: p.key, text: value };
  });
}

/** The text with each field written as its name: for search and for reading aloud. */
export function inWords(text: string, labels: FieldLabels): string {
  return textParts(text)
    .map((p) => (p.kind === "text" ? p.text : labels[p.key]))
    .join("");
}

/** The fields these texts use that the record has no value for, in the table's order. */
export function missingFields(
  texts: readonly (string | null | undefined)[],
  context: MergeContext,
): MergeFieldKey[] {
  const missing = new Set(texts.flatMap((t) => (t ? mergeTemplate(t, context).missing : [])));
  return MERGE_FIELDS.map((f) => f.key).filter((k) => missing.has(k));
}

/** The text filled in for one record; a field with no value stays a placeholder. */
export function fillText(text: string, context: MergeContext): string {
  return mergeTemplate(text, context).text;
}

// ---------- Campaign plays in the organisation's words ----------

const PLAY_WORDS: readonly [RegExp, NounKey, boolean][] = [
  [/\bleads\b/g, "lead", true],
  [/\bdeals\b/g, "deal", true],
  [/\bcustomers\b/g, "account", true],
  [/\baccounts\b/g, "account", true],
  [/\bproduct\b/g, "product", false],
];

/**
 * A campaign play's title in the organisation's words ("Introduce yourself to new enquiries").
 * Words the organisation kept from the business pack stay as written.
 */
export function playTitleIn(title: string, v: Vocabulary): string {
  let out = title;
  for (const [re, noun, plural] of PLAY_WORDS) {
    const theirs = plural ? v.nouns[noun].many : v.nouns[noun].one;
    const pack = plural ? B2B_NOUNS[noun].many : B2B_NOUNS[noun].one;
    if (theirs === pack) continue;
    out = out.replace(re, word(v, noun, { plural, lower: true }));
  }
  return out;
}

// ---------- The library list: who it needs, filters and order ----------

export type ApprovalState = "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";
export type MetaState = "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";

type Listed = {
  name: string;
  channel: TemplateChannel;
  subject: string | null;
  body: string;
  stageKey: string | null;
  purpose: string | null;
  active: boolean;
  approval: ApprovalState;
  waStatus: MetaState;
  updatedAt: string;
  stats?: { sent: number; replied: number };
};

/** What the person looking may do: write templates, approve them. */
export type Viewer = { canManage: boolean; canApprove: boolean };

/** Templates are listed and grouped in this order. */
export const CHANNEL_ORDER: readonly TemplateChannel[] = [
  TemplateChannel.SMS,
  TemplateChannel.EMAIL,
  TemplateChannel.WHATSAPP,
];

/** Reps can use it: switched on and approved. */
export function isOn(t: Pick<Listed, "active" | "approval">): boolean {
  return t.active && t.approval === "APPROVED";
}

/**
 * What waits on this person: a template waiting for approval (for those who approve), and a
 * WhatsApp template in use that Meta has not approved (for those who write templates).
 */
export function needsYou(
  t: Pick<Listed, "channel" | "active" | "approval" | "waStatus">,
  viewer: Viewer,
): boolean {
  if (t.approval === "PENDING") return viewer.canApprove;
  return (
    viewer.canManage &&
    t.channel === TemplateChannel.WHATSAPP &&
    isOn(t) &&
    (t.waStatus === "REJECTED" || t.waStatus === "NOT_SUBMITTED")
  );
}

/** Why it needs you, in words. */
export function needsWhy(t: Pick<Listed, "approval" | "waStatus">): string {
  if (t.approval === "PENDING") return "waiting for your approval";
  return t.waStatus === "REJECTED" ? "rejected by Meta" : "not sent to Meta";
}

/** Replies as a whole per cent of campaign sends, or null when none went out. */
export function replyRate(stats: { sent: number; replied: number } | undefined): number | null {
  if (!stats || stats.sent <= 0) return null;
  return Math.round((stats.replied / stats.sent) * 100);
}

export type TemplateFilter = {
  q: string;
  channel: TemplateChannel | "ALL";
  /** ALL, ANY (offered at every stage) or a stage key. */
  stage: string;
  /** ALL, NONE (no campaign) or a campaign play key. */
  purpose: string;
  status: "ALL" | "ON" | "OFF" | "NEEDS";
};

export const NO_FILTER: TemplateFilter = {
  q: "",
  channel: "ALL",
  stage: "ALL",
  purpose: "ALL",
  status: "ALL",
};

/** The templates the filters let through. `ignoreChannel` counts the channel tabs. */
export function filterTemplates<T extends Listed>(
  rows: readonly T[],
  f: TemplateFilter,
  labels: FieldLabels,
  viewer: Viewer,
  ignoreChannel = false,
): T[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((t) => {
    if (!ignoreChannel && f.channel !== "ALL" && t.channel !== f.channel) return false;
    if (f.stage === "ANY" && t.stageKey !== null) return false;
    if (f.stage !== "ALL" && f.stage !== "ANY" && t.stageKey !== f.stage) return false;
    if (f.purpose === "NONE" && t.purpose !== null) return false;
    if (f.purpose !== "ALL" && f.purpose !== "NONE" && t.purpose !== f.purpose) return false;
    if (f.status === "ON" && !isOn(t)) return false;
    if (f.status === "OFF" && t.active) return false;
    if (f.status === "NEEDS" && !needsYou(t, viewer)) return false;
    if (!q) return true;
    const words = `${t.name} ${inWords(t.subject ?? "", labels)} ${inWords(t.body, labels)}`;
    return words.toLowerCase().includes(q);
  });
}

export type TemplateSort = "name" | "replies" | "recent";

/** By channel then name (switched-off last), by reply rate, or newest change first. */
export function sortTemplates<T extends Listed>(rows: readonly T[], by: TemplateSort): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "en-GB", { sensitivity: "base" });
  const out = [...rows];
  if (by === "replies") {
    return out.sort(
      (a, b) =>
        (replyRate(b.stats) ?? -1) - (replyRate(a.stats) ?? -1) ||
        (b.stats?.sent ?? 0) - (a.stats?.sent ?? 0) ||
        byName(a, b),
    );
  }
  if (by === "recent") {
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || byName(a, b));
  }
  return out.sort(
    (a, b) =>
      CHANNEL_ORDER.indexOf(a.channel) - CHANNEL_ORDER.indexOf(b.channel) ||
      Number(!a.active) - Number(!b.active) ||
      byName(a, b),
  );
}

// ---------- Where a template is used ----------

export type TemplateUse =
  | { kind: "SEQUENCE"; id: string; name: string; step: number }
  | { kind: "CAMPAIGN"; id: string; name: string; at: string };

type StepRef = {
  order: number;
  templateId: string | null;
  variants: unknown;
  sequence: { id: string; name: string };
};
type CampaignRef = {
  id: string;
  name: string;
  templateId: string | null;
  variants: unknown;
  sentAt: Date | null;
  createdAt: Date;
};

/** The template ids in a { key, templateId }[] variants list. */
export function variantTemplateIds(variants: unknown): string[] {
  if (!Array.isArray(variants)) return [];
  return variants
    .map((v) => (v && typeof v === "object" ? (v as { templateId?: unknown }).templateId : null))
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** For each template, the sequence steps and campaigns that send it, sequences first. */
export function usageOf(
  steps: readonly StepRef[],
  campaigns: readonly CampaignRef[],
): Map<string, TemplateUse[]> {
  const out = new Map<string, TemplateUse[]>();
  const add = (id: string, use: TemplateUse) => {
    const list = out.get(id) ?? [];
    if (!list.some((u) => u.kind === use.kind && u.id === use.id)) list.push(use);
    out.set(id, list);
  };
  for (const s of [...steps].sort((a, b) => a.order - b.order)) {
    const ids = new Set([
      ...(s.templateId ? [s.templateId] : []),
      ...variantTemplateIds(s.variants),
    ]);
    for (const id of ids) {
      add(id, { kind: "SEQUENCE", id: s.sequence.id, name: s.sequence.name, step: s.order + 1 });
    }
  }
  const newest = [...campaigns].sort(
    (a, b) => (b.sentAt ?? b.createdAt).getTime() - (a.sentAt ?? a.createdAt).getTime(),
  );
  for (const c of newest) {
    const ids = new Set([
      ...(c.templateId ? [c.templateId] : []),
      ...variantTemplateIds(c.variants),
    ]);
    for (const id of ids) {
      add(id, {
        kind: "CAMPAIGN",
        id: c.id,
        name: c.name,
        at: (c.sentAt ?? c.createdAt).toISOString(),
      });
    }
  }
  return out;
}

// ---------- Email designs ----------

/** The block designer's blocks, without raw HTML (it would be sent and shown as written). */
export type EmailBlockType = Exclude<BlockType, "html">;
export type EmailBlock = Block & { type: EmailBlockType };
export type EmailDesign = { style: EmailStyle; blocks: EmailBlock[] };

export const EMAIL_BLOCK_TYPES: readonly EmailBlockType[] = [
  "heading",
  "text",
  "button",
  "image",
  "columns",
  "divider",
  "spacer",
  "social",
];

/** The plain-text body a design makes: what an email client without HTML shows. */
export function designText(design: EmailDesign): string {
  return design.blocks
    .map((b) => {
      switch (b.type) {
        case "heading":
        case "text":
          return b.text ?? "";
        case "button":
          return [b.text, b.href].filter(Boolean).join(": ");
        case "columns":
          return [b.left, b.right].filter(Boolean).join("\n\n");
        case "image":
        case "divider":
        case "spacer":
        case "social":
          return "";
      }
    })
    .filter((t) => t.trim())
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A design with every text filled in for one record, ready to be written as HTML. */
export function mergeDesign(design: EmailDesign, context: MergeContext): EmailDesign {
  const fill = (t: string | undefined) => (t === undefined ? t : fillText(t, context));
  return {
    style: design.style,
    blocks: design.blocks.map((b) => ({
      ...b,
      text: fill(b.text),
      href: fill(b.href),
      left: fill(b.left),
      right: fill(b.right),
    })),
  };
}

type LegacyBlock = { type?: unknown; text?: unknown; url?: unknown };
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** The first designer's blocks ({ type, text, url }) in today's design. */
export function designFromLegacy(blocks: readonly LegacyBlock[]): EmailDesign {
  const out: EmailBlock[] = [];
  for (const b of blocks) {
    const id = `l${out.length + 1}`;
    const text = str(b.text);
    const url = str(b.url);
    if (b.type === "heading") out.push({ id, type: "heading", text, level: 1, align: "left" });
    else if (b.type === "text" || b.type === "signature") out.push({ id, type: "text", text });
    else if (b.type === "button") out.push({ id, type: "button", text, href: url, align: "left" });
    else if (b.type === "image")
      out.push({ id, type: "image", src: url, text: "", align: "center" });
    else if (b.type === "divider") out.push({ id, type: "divider" });
  }
  return { style: { ...DEFAULT_STYLE }, blocks: out };
}

/** A plain email turned into a design: a heading for the subject, then the message. */
export function designFromText(body: string): EmailDesign {
  const blocks: EmailBlock[] = body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((text): EmailBlock => ({ id: newId(), type: "text", text, align: "left" }));
  return {
    style: { ...DEFAULT_STYLE },
    blocks: blocks.length ? blocks : [{ id: newId(), type: "text", text: "", align: "left" }],
  };
}

/** Where a new design starts: a greeting, a line to write over, a button and the signature. */
export function starterDesign(): EmailDesign {
  return {
    style: { ...DEFAULT_STYLE },
    blocks: [
      {
        id: newId(),
        type: "heading",
        text: "Hello {{contact_first_name}}",
        level: 2,
        align: "left",
      },
      { id: newId(), type: "text", text: "Write your message here.", align: "left" },
      { id: newId(), type: "button", text: "Book a time", href: "{{meeting_link}}", align: "left" },
      { id: newId(), type: "text", text: "Kind regards,\n{{sender_name}}", align: "left" },
    ],
  };
}

/** What a test email to yourself is filled in with: your own name, and example values. */
export function testContext(userName: string): MergeContext {
  return {
    contactFirstName: userName.split(" ")[0] || "there",
    company: "Your company",
    ownerName: userName,
    senderName: userName,
    product: "Example product",
    dealName: "Example deal",
    renewalDate: "30 Jan 2027",
    meetingLink: "https://example.com/book",
  };
}

/**
 * A test email to yourself: the subject marked [Test], the words, and for a designed email the
 * HTML too, every block filled in before it is written.
 */
export function testEmailFor(
  t: { name: string; subject: string | null; body: string; design: EmailDesign | null },
  context: MergeContext,
): { subject: string; text: string; html?: string } {
  return {
    subject: `[Test] ${fillText(t.subject ?? t.name, context)}`,
    text: fillText(t.body, context),
    ...(t.design ? { html: emailHtml(mergeDesign(t.design, context).blocks, t.design.style) } : {}),
  };
}

/** A new block for the designer. Text starts in plain words the writer changes. */
export function newEmailBlock(type: EmailBlockType): EmailBlock {
  const id = newId();
  switch (type) {
    case "heading":
      return { id, type, text: "Hello {{contact_first_name}}", level: 2, align: "left" };
    case "text":
      return { id, type, text: "Write something worth reading.", align: "left" };
    case "button":
      return { id, type, text: "Book a time", href: "{{meeting_link}}", align: "left" };
    case "image":
      return { id, type, src: "", text: "", align: "center" };
    case "columns":
      return { id, type, left: "Left column", right: "Right column" };
    case "divider":
      return { id, type };
    case "spacer":
      return { id, type, height: 24 };
    case "social":
      return { id, type, text: "Facebook, LinkedIn", align: "center" };
  }
}

// ---------- The editor's draft ----------

export type DraftButton = { type: "QUICK_REPLY" | "URL"; text: string; url: string };

/** A template as the editor holds it while it is written: every part as text. */
export type TemplateDraft = {
  /** null for a new template (or a copy not added yet). */
  id: string | null;
  name: string;
  channel: TemplateChannel;
  subject: string;
  body: string;
  stageKey: string | null;
  purpose: string | null;
  language: string;
  /** A designed email's blocks; null writes a plain email. */
  design: EmailDesign | null;
  /** Meta's name for it, kept as it was. */
  waName: string | null;
  waCategory: "" | "UTILITY" | "MARKETING";
  waHeader: string;
  waFooter: string;
  waButtons: DraftButton[];
};

type DraftSource = {
  id: string;
  name: string;
  channel: TemplateChannel;
  subject: string | null;
  body: string;
  stageKey: string | null;
  purpose: string | null;
  language: string;
  design: EmailDesign | null;
  waName: string | null;
  waCategory: string | null;
  waHeader: string | null;
  waFooter: string | null;
  waButtons: readonly { type: "QUICK_REPLY" | "URL"; text: string; url?: string }[] | null;
};

/** A new template's draft on a channel, optionally offered at a stage. */
export function blankDraft(
  channel: TemplateChannel,
  over: Partial<Omit<TemplateDraft, "id">> = {},
): TemplateDraft {
  return {
    id: null,
    name: "",
    channel,
    subject: "",
    body: "",
    stageKey: null,
    purpose: null,
    language: "en",
    design: null,
    waName: null,
    waCategory: "",
    waHeader: "",
    waFooter: "",
    waButtons: [],
    ...over,
  };
}

const category = (c: string | null): TemplateDraft["waCategory"] =>
  c === "UTILITY" || c === "MARKETING" ? c : "";

/** A saved template as a draft to edit. */
export function draftOf(t: DraftSource): TemplateDraft {
  return {
    id: t.id,
    name: t.name,
    channel: t.channel,
    subject: t.subject ?? "",
    body: t.body,
    stageKey: t.stageKey,
    purpose: t.purpose,
    language: t.language,
    design: t.design ? structuredClone(t.design) : null,
    waName: t.waName,
    waCategory: category(t.waCategory),
    waHeader: t.waHeader ?? "",
    waFooter: t.waFooter ?? "",
    waButtons: (t.waButtons ?? []).map((b) => ({ type: b.type, text: b.text, url: b.url ?? "" })),
  };
}

/** Duplicate: the same template as a new draft, named "(copy)" so it is free on its channel. */
export function copyDraft(t: DraftSource, takenOnChannel: readonly string[]): TemplateDraft {
  return { ...draftOf(t), id: null, name: copyName(t.name, takenOnChannel), waName: null };
}

/** What Save sends: the fields as text, the design and the buttons as JSON. */
export function draftInput(d: TemplateDraft): Record<string, string> {
  const wa = d.channel === TemplateChannel.WHATSAPP;
  const design = d.channel === TemplateChannel.EMAIL ? d.design : null;
  return {
    name: d.name.trim(),
    channel: d.channel,
    subject: d.channel === TemplateChannel.SMS ? "" : d.subject.trim(),
    body: design ? designText(design) : d.body.trim(),
    stageKey: d.stageKey ?? "",
    purpose: d.purpose ?? "",
    language: d.language,
    design: design ? JSON.stringify(design) : "",
    waName: wa ? (d.waName ?? "") : "",
    waCategory: wa ? d.waCategory : "",
    waHeader: wa ? d.waHeader.trim() : "",
    waFooter: wa ? d.waFooter.trim() : "",
    waButtons: wa
      ? JSON.stringify(
          d.waButtons.map((b) =>
            b.type === "URL"
              ? { type: b.type, text: b.text.trim(), url: b.url.trim() }
              : { type: b.type, text: b.text.trim() },
          ),
        )
      : "",
  };
}

/** True when saving would change nothing: what the editor asks before it closes. */
export function sameDraft(a: TemplateDraft, b: TemplateDraft): boolean {
  return JSON.stringify(draftInput(a)) === JSON.stringify(draftInput(b));
}

/**
 * Meta approved the words it reviewed: changing them sends a WhatsApp template back for review
 * (updateTemplate does this). The editor says so before the save.
 */
export function metaWordsChanged(
  d: TemplateDraft,
  t: Pick<DraftSource, "channel" | "body" | "waHeader" | "waFooter" | "waButtons"> & {
    waStatus: MetaState;
  },
): boolean {
  if (t.channel !== TemplateChannel.WHATSAPP || d.channel !== TemplateChannel.WHATSAPP)
    return false;
  if (t.waStatus === "NOT_SUBMITTED") return false;
  return (
    d.body.trim() !== t.body.trim() ||
    d.waHeader.trim() !== (t.waHeader ?? "").trim() ||
    d.waFooter.trim() !== (t.waFooter ?? "").trim() ||
    buttonsKey(d.waButtons) !== buttonsKey(t.waButtons)
  );
}

function buttonsKey(
  buttons: readonly { type: "QUICK_REPLY" | "URL"; text: string; url?: string }[] | null,
): string {
  return JSON.stringify(
    (buttons ?? []).map((b) => [
      b.type,
      b.text.trim(),
      b.type === "URL" ? (b.url ?? "").trim() : "",
    ]),
  );
}

export type DraftErrors = Partial<Record<"name" | "subject" | "body" | "buttons", string>>;

/**
 * The editor's checks before it saves, in the server's words (templateInputSchema checks
 * again). `others` are the organisation's other templates, for the name.
 */
export function draftErrors(
  d: TemplateDraft,
  others: readonly { id: string; channel: TemplateChannel; name: string }[],
  channelLabel: string,
): DraftErrors {
  const e: DraftErrors = {};
  const name = d.name.trim();
  if (!name) e.name = "Give the template a name.";
  else if (name.length > NAME_MAX) e.name = "Keep the name under 80 characters.";
  else if (
    others.some(
      (t) =>
        t.id !== d.id &&
        t.channel === d.channel &&
        t.name.trim().toLowerCase() === name.toLowerCase(),
    )
  )
    e.name = `Another ${channelLabel} template is called this.`;
  if (d.channel === TemplateChannel.EMAIL && !d.subject.trim())
    e.subject = "Give the email a subject.";
  const body = d.channel === TemplateChannel.EMAIL && d.design ? designText(d.design) : d.body;
  if (!body.trim()) e.body = "Write the message.";
  else if (d.channel === TemplateChannel.SMS && body.trim().length > 480)
    e.body = "Keep an SMS under 480 characters.";
  else if (d.channel === TemplateChannel.WHATSAPP && body.trim().length > 1024)
    e.body = "Keep the message under 1,024 characters.";
  if (d.channel === TemplateChannel.WHATSAPP && d.waButtons.some((b) => !b.text.trim()))
    e.buttons = "Name every button, or remove the empty one.";
  return e;
}
