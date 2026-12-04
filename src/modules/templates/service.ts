// templates module - message templates with merge fields (E14-04). Pure rules: the merge
// fields table, merging a template for one record, what blocks a send, SMS parts, and which
// templates a composer offers. No database and no clock in here.

import { TemplateChannel } from "@prisma/client";

import { DEFAULT_CURRENCY, formatMoney } from "@/lib/money";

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

/** Three to start with on each channel. Offered on the empty state and seeded for demos. */
export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    name: "SMS: first hello",
    channel: TemplateChannel.SMS,
    subject: null,
    body: "Hi {{contact_first_name}}, this is {{owner_name}}. Thanks for your interest. When is a good time for a short call about {{company}}?",
  },
  {
    name: "SMS: follow up",
    channel: TemplateChannel.SMS,
    subject: null,
    body: "Hi {{contact_first_name}}, following up on my last message. Is this still on your list for {{company}}? Happy to call when it suits you. {{owner_name}}",
  },
  {
    name: "SMS: quote sent",
    channel: TemplateChannel.SMS,
    subject: null,
    body: "Hi {{contact_first_name}}, I have sent the {{product}} quote for {{company}}: {{deal_amount}}. Any questions, call me. {{owner_name}}",
  },
  {
    name: "Email: introduction",
    channel: TemplateChannel.EMAIL,
    subject: "A quick introduction for {{company}}",
    body: "Hello {{contact_first_name}},\n\nThank you for getting in touch. I look after {{company}} and would like to understand what you need before I suggest anything.\n\nCould we speak for 15 minutes this week?\n\nKind regards,\n{{owner_name}}",
  },
  {
    name: "Email: proposal follow up",
    channel: TemplateChannel.EMAIL,
    subject: "Your {{product}} proposal",
    body: "Hello {{contact_first_name}},\n\nI am following up on the {{product}} proposal for {{company}}, at {{deal_amount}}.\n\nIs there anything you would like changed, or anyone else who should see it?\n\nKind regards,\n{{owner_name}}",
  },
  {
    name: "Email: book a meeting",
    channel: TemplateChannel.EMAIL,
    subject: "A time to talk, {{contact_first_name}}?",
    body: "Hello {{contact_first_name}},\n\nIt would be good to walk you through the options for {{company}}. You can pick a time that suits you here: {{meeting_link}}\n\nKind regards,\n{{owner_name}}",
  },
  {
    name: "WhatsApp: first hello",
    channel: TemplateChannel.WHATSAPP,
    subject: null,
    body: "Hello {{contact_first_name}}, {{owner_name}} here. Thanks for reaching out about {{company}}. What would you like to know first?",
  },
  {
    name: "WhatsApp: follow up",
    channel: TemplateChannel.WHATSAPP,
    subject: null,
    body: "Hello {{contact_first_name}}, just checking in on my last message. Shall I call you, or is WhatsApp easier?",
  },
  {
    name: "WhatsApp: quote sent",
    channel: TemplateChannel.WHATSAPP,
    subject: null,
    body: "Hello {{contact_first_name}}, the {{product}} quote for {{company}} is with you: {{deal_amount}}. Tell me if anything needs changing.",
  },
];
