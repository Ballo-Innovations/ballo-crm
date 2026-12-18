/**
 * Content studio: the content plan (the messages for a goal, spread over some days), the brand
 * kit as words for Brutus, calendar files, and the email block model the Templates designer
 * uses. Pure functions: nothing here touches the database.
 */

import { TemplateChannel } from "@prisma/client";

import {
  BRAND_TONES,
  EMPTY_BRAND_KIT,
  PLAN_MAX_ITEMS,
  brandKitSchema,
  type BrandKit,
  type PlanRow,
  type PlanSnapshot,
} from "./types";

// ---------- Email blocks ----------

export type BlockType =
  "heading" | "text" | "button" | "image" | "divider" | "spacer" | "columns" | "social" | "html";

export type Block = {
  id: string;
  type: BlockType;
  text?: string;
  href?: string;
  src?: string;
  align?: "left" | "center" | "right";
  level?: 1 | 2 | 3;
  height?: number;
  color?: string;
  left?: string;
  right?: string;
};

export type EmailStyle = {
  backdrop: string;
  canvas: string;
  text: string;
  accent: string;
  font: FontKey;
};

export const FONTS = {
  "Modern Sans": "Helvetica, Arial, sans-serif",
  "Book Sans": "Optima, Candara, 'Noto Sans', sans-serif",
  "Geometric Sans": "Avenir, 'Avenir Next', Montserrat, sans-serif",
  "Rounded Sans": "'SF Pro Rounded', 'Arial Rounded MT Bold', sans-serif",
  "Modern Serif": "Charter, 'Bitstream Charter', Georgia, serif",
  "Book Serif": "'Iowan Old Style', Palatino, Georgia, serif",
  Monospace: "Menlo, Consolas, monospace",
} as const;
export type FontKey = keyof typeof FONTS;

export const DEFAULT_STYLE: EmailStyle = {
  backdrop: "#f2f2ee",
  canvas: "#ffffff",
  text: "#111111",
  accent: "#111111",
  font: "Modern Sans",
};

export const BLOCK_LABEL: Record<BlockType, string> = {
  heading: "Heading",
  text: "Text",
  button: "Button",
  image: "Image",
  divider: "Divider",
  spacer: "Spacer",
  columns: "Columns",
  social: "Social links",
  html: "HTML",
};

let seq = 0;
export function newId(): string {
  seq += 1;
  return `b${Date.now().toString(36)}${seq}`;
}

export function newBlock(type: BlockType): Block {
  const id = newId();
  switch (type) {
    case "heading":
      return { id, type, text: "Hello {{contact_first_name}}", level: 1, align: "left" };
    case "text":
      return { id, type, text: "Write something worth reading.", align: "left" };
    case "button":
      return { id, type, text: "Find out more", href: "https://www.example.com", align: "left" };
    case "image":
      return { id, type, src: "", text: "Image", align: "center" };
    case "divider":
      return { id, type };
    case "spacer":
      return { id, type, height: 24 };
    case "columns":
      return { id, type, left: "Left column", right: "Right column" };
    case "social":
      return { id, type, text: "Facebook, LinkedIn, X", align: "center" };
    case "html":
      return { id, type, text: "<p>Custom HTML</p>" };
  }
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const lines = (s: string) => esc(s).replace(/\n/g, "<br>");
const safeHref = (h?: string) => (h && /^(https?:|mailto:|tel:)/i.test(h) ? esc(h) : "#");

/** One block as table-safe email HTML. HTML blocks are written by the user and kept as is. */
export function blockHtml(b: Block, s: EmailStyle): string {
  const align = b.align ?? "left";
  switch (b.type) {
    case "heading": {
      const size = b.level === 3 ? 18 : b.level === 2 ? 22 : 28;
      return `<h${b.level ?? 1} style="margin:0 0 12px;font-size:${size}px;line-height:1.25;text-align:${align};color:${s.text}">${lines(b.text ?? "")}</h${b.level ?? 1}>`;
    }
    case "text":
      return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;text-align:${align};color:${s.text}">${lines(b.text ?? "")}</p>`;
    case "button":
      return `<div style="text-align:${align};margin:8px 0 18px"><a href="${safeHref(b.href)}" style="display:inline-block;background:${b.color ?? s.accent};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;font-size:14px">${esc(b.text ?? "")}</a></div>`;
    case "image":
      return b.src
        ? `<div style="text-align:${align};margin:0 0 14px"><img src="${safeHref(b.src)}" alt="${esc(b.text ?? "")}" style="max-width:100%;border-radius:12px"></div>`
        : `<div style="margin:0 0 14px;background:#ecece6;border-radius:12px;padding:40px 0;text-align:center;color:#777;font-size:13px">${esc(b.text || "Image")}</div>`;
    case "divider":
      return `<hr style="border:none;border-top:1px solid #e3e3dc;margin:18px 0">`;
    case "spacer":
      return `<div style="height:${b.height ?? 24}px"></div>`;
    case "columns":
      return `<table role="presentation" width="100%" style="margin:0 0 14px"><tr><td width="50%" valign="top" style="padding-right:8px;font-size:14px;line-height:1.5;color:${s.text}">${lines(b.left ?? "")}</td><td width="50%" valign="top" style="padding-left:8px;font-size:14px;line-height:1.5;color:${s.text}">${lines(b.right ?? "")}</td></tr></table>`;
    case "social": {
      const names = (b.text ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      return `<div style="text-align:${align};margin:8px 0 14px">${names.map((n) => `<span style="display:inline-block;margin:0 4px;padding:6px 12px;border:1px solid #d8d8d0;border-radius:999px;font-size:12px;color:${s.text}">${esc(n)}</span>`).join("")}</div>`;
    }
    case "html":
      return b.text ?? "";
  }
}

/** The whole email as an HTML document (merge fields are filled in before, by the caller). */
export function emailHtml(blocks: Block[], s: EmailStyle): string {
  const body = blocks.map((b) => blockHtml(b, s)).join("\n");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${s.backdrop};font-family:${FONTS[s.font]}"><table role="presentation" width="100%" style="background:${s.backdrop};padding:24px 12px"><tr><td align="center"><table role="presentation" width="100%" style="max-width:600px;background:${s.canvas};border-radius:16px;padding:32px 28px;text-align:left"><tr><td>${body}</td></tr></table></td></tr></table></body></html>`;
  return html;
}

// ---------- Content plan ----------

/** One message of a plan before it is saved. */
export type PlanDraftItem = {
  position: number;
  /** The day it goes, YYYY-MM-DD. */
  sendOn: string;
  channel: TemplateChannel;
  moment: string;
  rationale: string;
  /** Emails only. */
  subject: string;
  body: string;
};

export const MOMENTS = [
  ["Teaser", "Open the conversation before the main push so the offer is not a surprise."],
  ["Launch", "Say the offer plainly with one clear action."],
  ["Social proof", "Show who already uses it: trust moves buyers more than discounts."],
  ["Reminder", "A short nudge to people who have not acted yet."],
  ["Last call", "Name the deadline. Urgency works best on the final touch."],
  ["Thank you", "Close the loop with people who acted, and ask for a referral."],
] as const;

/** The day `n` days after `day` (both YYYY-MM-DD), counted in UTC so no time zone moves it. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A plan for `goal`: `count` messages spread across the days, rotating the chosen channels. */
export function buildPlan(opts: {
  goal: string;
  startsOn: string;
  days: number;
  count: number;
  channels: readonly TemplateChannel[];
}): PlanDraftItem[] {
  const channels = opts.channels.length ? opts.channels : [TemplateChannel.SMS];
  const count = Math.max(1, Math.min(PLAN_MAX_ITEMS, Math.round(opts.count)));
  const step = count > 1 ? Math.max(0, opts.days - 1) / (count - 1) : 0;
  const goal = opts.goal.trim() || "our offer";
  return Array.from({ length: count }, (_, i) => {
    const [moment, rationale] =
      MOMENTS[Math.min(MOMENTS.length - 1, Math.floor((i / count) * MOMENTS.length))]!;
    const channel = channels[i % channels.length]!;
    return {
      position: i,
      sendOn: addDays(opts.startsOn, Math.round(i * step)),
      channel,
      moment,
      rationale,
      ...draftFor(moment, channel, goal),
    };
  });
}

const FIRST = "{{contact_first_name}}";
const COMPANY = "{{company}}";
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The first draft of one moment, with merge fields where a person's details go. */
function draftFor(
  moment: string,
  channel: TemplateChannel,
  goal: string,
): { subject: string; body: string } {
  const email = channel === TemplateChannel.EMAIL;
  const short = (subject: string, body: string) => ({ subject: email ? subject : "", body });
  switch (moment) {
    case "Teaser":
      return email
        ? {
            subject: `Something new is coming for ${COMPANY}`,
            body: `Hi ${FIRST},\n\nNext week we are launching ${goal}. We built it for teams like ${COMPANY} and wanted you to hear first.`,
          }
        : short(
            "",
            `Hi ${FIRST}, something new is coming for ${COMPANY} next week: ${goal}. Watch this space.`,
          );
    case "Launch":
      return email
        ? {
            subject: `${capital(goal)} is live`,
            body: `Hi ${FIRST},\n\n${capital(goal)} is live today. Here is what it means for ${COMPANY}, and how to start in five minutes.`,
          }
        : short("", `${FIRST}, it's live: ${goal}. Reply YES and we'll call you today.`);
    case "Social proof":
      return short(
        `How others use ${goal}`,
        `${FIRST}, businesses near you already use ${goal}. Want to see how they set it up?`,
      );
    case "Reminder":
      return short(
        "A quick reminder",
        `Quick reminder ${FIRST}: ${goal}. Still interested? Reply and we'll sort it.`,
      );
    case "Last call":
      return short(
        `Last day: ${goal}`,
        `Last day ${FIRST}: ${goal} closes tonight. Reply now to keep your place.`,
      );
    default:
      return short(
        "Thank you",
        `Thank you ${FIRST} for joining ${goal}. Know someone who should too? Forward this.`,
      );
  }
}

/** A plan as Undo of its delete sends it back: the same ids, its template links. */
export function snapshotOf(plan: PlanRow): PlanSnapshot {
  return {
    id: plan.id,
    goal: plan.goal,
    startsOn: plan.startsOn,
    days: plan.days,
    channels: plan.channels,
    items: plan.items.map((i) => ({
      id: i.id,
      sendOn: i.sendOn,
      channel: i.channel,
      moment: i.moment,
      rationale: i.rationale,
      subject: i.subject,
      body: i.body,
      templateId: i.template?.id ?? null,
    })),
  };
}

// ---------- Calendar ----------

const icsText = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** RFC 5545 keeps lines to 75 octets; longer ones go on as lines that start with a space. */
function fold(line: string): string {
  const bytes = new TextEncoder();
  if (bytes.encode(line).length <= 75) return line;
  const out: string[] = [];
  let part = "";
  for (const ch of line) {
    const limit = out.length ? 74 : 75;
    if (bytes.encode(part + ch).length > limit) {
      out.push(part);
      part = ch;
    } else part += ch;
  }
  out.push(part);
  return out.join("\r\n ");
}

const stampOf = (at: Date) =>
  at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/**
 * A calendar file with one all-day reminder per message: the day it goes, what to send and the
 * draft in words. Opens in Google Calendar, Outlook and a phone's calendar alike.
 */
export function planIcs(
  goal: string,
  items: readonly {
    id: string;
    sendOn: string;
    channelLabel: string;
    moment: string;
    subject: string;
    text: string;
  }[],
  now: Date,
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//BalloCRM//Content plan//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const item of items) {
    const description = item.subject ? `Subject: ${item.subject}\n\n${item.text}` : item.text;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.id}@ballocrm`,
      `DTSTAMP:${stampOf(now)}`,
      `DTSTART;VALUE=DATE:${item.sendOn.replace(/-/g, "")}`,
      `DTEND;VALUE=DATE:${addDays(item.sendOn, 1).replace(/-/g, "")}`,
      `SUMMARY:${icsText(`Send the ${item.moment.toLowerCase()} ${item.channelLabel} for ${goal}`)}`,
      `DESCRIPTION:${icsText(description)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

// ---------- Brand kit ----------

/** A stored kit read back; anything that no longer parses gives the empty kit. */
export function readBrandKit(raw: unknown): BrandKit {
  if (raw === null || raw === undefined) return EMPTY_BRAND_KIT;
  const parsed = brandKitSchema.safeParse(raw);
  return parsed.success ? parsed.data : EMPTY_BRAND_KIT;
}

/** How much of the profile is filled in, 0 to 100, for the meter on the kit. */
export function kitFilled(kit: BrandKit): number {
  const parts = [
    kit.tagline,
    kit.value,
    kit.tones.join(""),
    kit.customers,
    kit.headingFont,
    kit.bodyFont,
    kit.avoidWords.join(""),
  ];
  return Math.round((parts.filter((p) => p.trim()).length / parts.length) * 100);
}

/** The tones as the kit keeps them: the known ones, in the kit's order, each once. */
export function tonesOf(text: string): BrandKit["tones"] {
  const said = new Set(text.split(",").map((t) => t.trim().toLowerCase()));
  return BRAND_TONES.filter((t) => said.has(t.toLowerCase()));
}

/** A list with `item` put back at `at` (or first), without a copy of it. */
export function putAt<T extends { id: string }>(list: readonly T[], item: T, at?: number): T[] {
  const rest = list.filter((x) => x.id !== item.id);
  const i = Math.max(0, Math.min(rest.length, at ?? 0));
  return [...rest.slice(0, i), item, ...rest.slice(i)];
}

/** The two halves of the kit Brutus gets with a draft: facts it may use, and what to avoid. */
export type BrandForDraft = { facts: string[]; avoid: string[] };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s);

/**
 * The kit as short lines for a Brutus draft: only what was filled in. Products and messages
 * that worked are facts the draft may use; banned words and messages to avoid only steer it.
 */
export function brandForDraft(kit: BrandKit): BrandForDraft {
  const facts: string[] = [];
  if (kit.tagline) facts.push(`Tagline: ${kit.tagline}`);
  if (kit.value) facts.push(`What we offer: ${clip(kit.value, 300)}`);
  if (kit.customers) facts.push(`Who we serve: ${kit.customers}`);
  if (kit.tones.length) facts.push(`Tone of voice: ${kit.tones.join(", ")}`);
  for (const p of kit.products.slice(0, 8))
    facts.push(
      `Product: ${p.name}${p.price ? `, ${p.price}` : ""}${p.description ? `. ${clip(p.description, 160)}` : ""}`,
    );
  for (const g of kit.good.slice(0, 3))
    facts.push(`A message that worked: ${clip(g.text, 300)}${g.why ? ` (${g.why})` : ""}`);
  const avoid: string[] = [];
  if (kit.avoidWords.length) avoid.push(`Never use these words: ${kit.avoidWords.join(", ")}`);
  for (const b of kit.bad.slice(0, 3))
    avoid.push(`Do not write like this: ${clip(b.text, 300)}${b.why ? ` (${b.why})` : ""}`);
  return { facts, avoid };
}

/** A short, stable fingerprint of the kit's draft lines, so a changed kit asks Brutus again. */
export function brandKey(b: BrandForDraft): string {
  const text = [...b.facts, ...b.avoid].join("\n");
  if (!text) return "";
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
