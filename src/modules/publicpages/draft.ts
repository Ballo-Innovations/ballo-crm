// publicpages module - drafting a form with Brutus. Pure: no database, no network.
//
// The admin says what the form is for; Brutus proposes the title, questions and texts as JSON.
// `acceptFormDraftReply` turns that into a draft that passes the same rules as a form a person
// builds by hand, or refuses it, and the caller then uses `templateFormDraft`. Nothing is saved
// here: the draft fills the editor and the admin saves it with the normal Save button.

import {
  COMPANY_KEY,
  DEFAULT_FIELDS,
  EMAIL_KEY,
  FIELD_TYPES,
  FIELD_TYPE_LABEL,
  formDraftSchema,
  MAX_FIELDS,
  NAME_KEY,
  PHONE_KEY,
  type FieldType,
  type FormDraft,
  type PageField,
} from "./types";

type ReplyCheck = { ok: true; text: string } | { ok: false; reason: string };

const DEFAULT_THANK_YOU = "Thanks, we have your details and will be in touch soon.";
const NAME_FIELD: PageField = { key: NAME_KEY, label: "Your name", type: "TEXT", required: true };
const EMAIL_FIELD: PageField = { key: EMAIL_KEY, label: "Email", type: "EMAIL", required: true };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The first JSON object in a reply, ignoring a code fence or words around it. */
function extractJson(reply: string): unknown {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(reply.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).trim() : "";

/** A question key the page rules accept: lower-case letters, numbers and _, a letter first. */
export function keyFrom(raw: string): string {
  const k = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const lettered = /^[a-z]/.test(k) ? k : `q_${k}`;
  return lettered.slice(0, 40).replace(/_+$/, "") || "question";
}

/** A page address from a title: 2 to 60 lower-case letters, numbers and hyphens. */
export function slugFromTitle(title: string): string {
  const s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s.length >= 2 ? s : "form";
}

/**
 * Adds back what every form needs: the name question first, and an email or a phone so the team
 * can reply. Then keeps it to the most questions a page may have.
 */
function withRequiredQuestions(fields: PageField[]): PageField[] {
  const out = [...fields];
  if (!out.some((f) => f.key === NAME_KEY)) out.unshift(NAME_FIELD);
  if (!out.some((f) => f.key === EMAIL_KEY || f.key === PHONE_KEY)) {
    out.splice(out.findIndex((f) => f.key === NAME_KEY) + 1, 0, EMAIL_FIELD);
  }
  // Too many: drop from the end, never the name or the contact question.
  while (out.length > MAX_FIELDS) {
    const last = out
      .map((f) => f.key)
      .findLastIndex((k) => k !== NAME_KEY && k !== EMAIL_KEY && k !== PHONE_KEY);
    out.splice(last, 1);
  }
  return out;
}

/**
 * Checks a Brutus reply and turns it into a draft, as JSON text (the form the cache keeps).
 * Bad parts are tidied (keys, unknown answer types become short answers, repeats go) and missing
 * essentials are added; a reply with no title or no questions at all is refused.
 */
export function acceptFormDraftReply(reply: string): ReplyCheck {
  const json = extractJson(reply);
  if (!isRecord(json)) return { ok: false, reason: "not JSON" };
  const title = text(json.title, 120);
  if (!title) return { ok: false, reason: "no title" };
  if (!Array.isArray(json.fields) || json.fields.length === 0) {
    return { ok: false, reason: "no questions" };
  }

  const fields: PageField[] = [];
  for (const row of json.fields) {
    if (!isRecord(row)) continue;
    const label = text(row.label, 120);
    if (!label) continue;
    const key = keyFrom(typeof row.key === "string" && row.key.trim() ? row.key : label);
    if (fields.some((f) => f.key === key)) continue;
    const type: FieldType = (FIELD_TYPES as readonly string[]).includes(String(row.type))
      ? (row.type as FieldType)
      : "TEXT";
    fields.push({ key, label, type, required: row.required === true });
  }
  if (!fields.length) return { ok: false, reason: "no usable questions" };

  const intro = text(json.intro, 600);
  const consent = text(json.consentText, 300);
  const draft = formDraftSchema.safeParse({
    title,
    intro: intro || null,
    fields: withRequiredQuestions(fields),
    consentText: consent || null,
    thankYou: text(json.thankYou, 600) || DEFAULT_THANK_YOU,
  });
  if (!draft.success) return { ok: false, reason: "does not pass the form rules" };
  return { ok: true, text: JSON.stringify(draft.data) };
}

/** "  website contact form " -> "Website contact form" (a title from the admin's own words). */
function titleFrom(purpose: string): string {
  const t = purpose.replace(/\s+/g, " ").trim().slice(0, 80).trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "New form";
}

const has = (purpose: string, words: string[]) =>
  words.some((w) => new RegExp(`\\b${w}`, "i").test(purpose));

/**
 * The draft when Brutus can't help: a few kinds of form picked by the words in the purpose,
 * otherwise the standard questions. Every one saves as it is.
 */
export function templateFormDraft(purpose: string): FormDraft {
  const title = titleFrom(purpose);
  const company: PageField = { key: COMPANY_KEY, label: "Company", type: "TEXT", required: false };
  const phone: PageField = { key: PHONE_KEY, label: "Phone", type: "PHONE", required: false };

  if (has(purpose, ["newsletter", "mailing", "subscribe", "updates"])) {
    return {
      title,
      intro: "Leave your name and email to hear from us.",
      fields: [NAME_FIELD, EMAIL_FIELD],
      consentText: "Yes, send me news and offers by email",
      thankYou: "Thanks, you're on the list.",
    };
  }
  if (has(purpose, ["event", "stand", "booth", "expo", "conference", "summit", "indaba", "fair"])) {
    return {
      title,
      intro: "Thanks for stopping by. Leave your details and we'll follow up after the event.",
      fields: [
        NAME_FIELD,
        EMAIL_FIELD,
        phone,
        company,
        {
          key: "interest",
          label: "What would you like to hear more about?",
          type: "LONG_TEXT",
          required: false,
        },
      ],
      consentText: "Yes, keep me posted about news and offers",
      thankYou: "Thanks for visiting us. We'll be in touch after the event.",
    };
  }
  if (has(purpose, ["demo", "tour", "visit", "meeting", "call", "appointment", "consult"])) {
    return {
      title,
      intro: "Tell us when suits you and we'll confirm a time.",
      fields: [
        NAME_FIELD,
        EMAIL_FIELD,
        { ...phone, required: true },
        company,
        { key: "preferred_time", label: "When suits you?", type: "TEXT", required: false },
        {
          key: "message",
          label: "Anything we should prepare?",
          type: "LONG_TEXT",
          required: false,
        },
      ],
      consentText: null,
      thankYou: "Thanks, we'll confirm a time with you shortly.",
    };
  }
  return {
    title,
    intro: null,
    fields: DEFAULT_FIELDS.map((f) => ({ ...f })),
    consentText: null,
    thankYou: DEFAULT_THANK_YOU,
  };
}

/** What Brutus is asked. The organisation's name and the admin's words; no customer data. */
export function buildFormDraftPrompt(input: { purpose: string; organisation: string }): string {
  return [
    `Draft a short public form for ${input.organisation}. People fill it in on a web page or by scanning a QR code, and each reply becomes a lead in the CRM.`,
    `What the form is for, in the team's own words: ${input.purpose}`,
    "",
    `Write a title (at most 120 characters), an optional one or two sentence introduction, and at most ${MAX_FIELDS} questions, usually four to seven: ask only what the team needs to follow up.`,
    `Each question has a key (lower-case letters, numbers and _, starting with a letter), a label people read, a type and whether it is required. Types: ${FIELD_TYPES.map((t) => `${t} (${FIELD_TYPE_LABEL[t].toLowerCase()})`).join(", ")}.`,
    `Always ask "${NAME_KEY}" first, and "${EMAIL_KEY}" or "${PHONE_KEY}" (or both) so the team can reply. Use the key "${COMPANY_KEY}" for the organisation someone belongs to. These keys fill the lead's own fields; every other answer is kept in its notes.`,
    "Add a consent question (consentText) only when the form is for news, offers or marketing; otherwise null.",
    "Write a short thank-you text people see after sending. Plain, friendly words; no promises about prices or dates.",
    "",
    "Reply with JSON only, no other text, in exactly this shape:",
    '{"title":"...","intro":"...","fields":[{"key":"name","label":"Your name","type":"TEXT","required":true}],"consentText":null,"thankYou":"..."}',
  ].join("\n");
}
