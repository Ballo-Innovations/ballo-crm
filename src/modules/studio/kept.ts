// studio module - what the old Content studio kept in one browser (localStorage
// "ballo.studio.*"), read so "Bring over what this browser kept" can save it for the team once.
// Pure: the page passes in what it read.

import { TemplateChannel } from "@prisma/client";

import {
  EMAIL_BLOCK_TYPES,
  blankDraft,
  designText,
  draftInput,
  type EmailBlock,
  type EmailBlockType,
  type EmailDesign,
} from "@/modules/templates/service";

import { DEFAULT_STYLE, FONTS, daysBetween, tonesOf, type FontKey } from "./service";
import {
  BRAND_COLOURS,
  BRAND_LANGUAGES,
  BRAND_LIST_MAX,
  EMPTY_BRAND_KIT,
  PLAN_MAX_DAYS,
  PLAN_MAX_ITEMS,
  brandKitSchema,
  isDay,
  keptPlanSchema,
  type BrandKit,
  type BringOver,
  type KeptPlan,
} from "./types";

/** The keys the old studio wrote, after "ballo.studio.". */
export const KEPT_KEYS = [
  "brand",
  "products",
  "good",
  "bad",
  "plans",
  "messages",
  "emails",
  "whatsapp",
] as const;
export type KeptKey = (typeof KEPT_KEYS)[number];
export const KEPT_PREFIX = "ballo.studio.";
/** Set once the browser's work was brought over (or waved away), so the offer goes. */
export const BROUGHT_OVER_KEY = "ballo.studio.broughtOver";

export type ReadKept = (key: KeptKey) => string | null;

const LEGACY_FIELD: Record<string, string> = { name: "contact_first_name", company: "company" };
const LEGACY_WORD: Record<string, string> = {
  city: "your area",
  province: "your province",
  country: "Zambia",
};
const LEGACY_BLANK = new Set(["lastName", "email", "phone", "source", "unsubscribeUrl"]);
const TOKEN = /(?<![\w.])@([a-zA-Z]\w*)(?:\|(?:"([^"]*)"|([^\s,.!?;:]+)))?/g;

/** The old studio's tags (@name, @city|"your town") as merge fields, or as plain words. */
export function fromStudioTokens(text: string): string {
  return text.replace(TOKEN, (whole, key: string, quoted?: string, bare?: string) => {
    const field = LEGACY_FIELD[key];
    if (field) return `{{${field}}}`;
    const word = quoted ?? bare ?? LEGACY_WORD[key];
    if (word !== undefined) return word;
    return LEGACY_BLANK.has(key) ? "" : whole;
  });
}

function json(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const cut = (v: unknown, max: number) => str(v).trim().slice(0, max);
const hexOr = (v: unknown, fallback: string) => {
  const s = str(v).trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s : fallback;
};

/** The brand kit the browser kept, or null when it kept none (or none of it reads). */
export function keptKit(read: ReadKept): BrandKit | null {
  const brand = obj(json(read("brand")));
  const products = arr(json(read("products"))).map(obj);
  const good = arr(json(read("good"))).map(obj);
  const bad = arr(json(read("bad"))).map(obj);
  if (!Object.keys(brand).length && !products.length && !good.length && !bad.length) return null;
  const language = BRAND_LANGUAGES.find((l) => l === str(brand.language)) ?? "English";
  const example = (x: Record<string, unknown>, i: number) => ({
    id: cut(x.id, 40) || `kept${i}`,
    text: fromStudioTokens(cut(x.text, 1000)),
    why: cut(x.why, 300),
  });
  const parsed = brandKitSchema.safeParse({
    tagline: cut(brand.tagline, 120),
    value: cut(brand.value, 600),
    tones: tonesOf(str(brand.tone)),
    language,
    avoidWords: [...new Set(arr(brand.avoidWords).map((w) => cut(w, 40)))]
      .filter(Boolean)
      .slice(0, 50),
    customers: cut(brand.customers, 300),
    headingFont: cut(brand.headingFont, 60),
    bodyFont: cut(brand.bodyFont, 60),
    colours: Object.fromEntries(
      BRAND_COLOURS.map((k) => [k, hexOr(brand[k], EMPTY_BRAND_KIT.colours[k])]),
    ),
    products: products
      .map((p, i) => {
        const link = cut(p.link, 300);
        return {
          id: cut(p.id, 40) || `kept${i}`,
          name: cut(p.name, 120),
          description: cut(p.description, 600),
          price: cut(p.price, 60),
          link: /^https?:\/\/\S+$/i.test(link) ? link : "",
        };
      })
      .filter((p) => p.name)
      .slice(0, BRAND_LIST_MAX.products),
    good: good
      .map(example)
      .filter((e) => e.text)
      .slice(0, BRAND_LIST_MAX.good),
    bad: bad
      .map(example)
      .filter((e) => e.text)
      .slice(0, BRAND_LIST_MAX.bad),
  });
  return parsed.success ? parsed.data : null;
}

const CHANNEL_OF: Record<string, TemplateChannel> = {
  sms: TemplateChannel.SMS,
  whatsapp: TemplateChannel.WHATSAPP,
  email: TemplateChannel.EMAIL,
};

/** The plans the browser kept, with their messages as they were written. */
export function keptPlans(read: ReadKept): KeptPlan[] {
  const out: KeptPlan[] = [];
  for (const raw of arr(json(read("plans")))) {
    const plan = obj(raw);
    const goal = cut(plan.goal, 120);
    const items = arr(plan.items)
      .map(obj)
      .flatMap((item) => {
        const channel = CHANNEL_OF[str(item.channel)];
        const sendOn = str(item.date);
        const body = fromStudioTokens(cut(item.sample, 4000));
        if (!channel || !isDay(sendOn) || !body) return [];
        const moment = cut(item.moment, 60) || "Message";
        return [
          {
            sendOn,
            channel,
            moment,
            rationale: cut(item.rationale, 300),
            subject: channel === TemplateChannel.EMAIL ? `${moment}: ${goal}`.slice(0, 200) : "",
            body,
          },
        ];
      })
      .slice(0, PLAN_MAX_ITEMS);
    if (!goal || !items.length) continue;
    const days = items.map((i) => i.sendOn).sort();
    const parsed = keptPlanSchema.safeParse({
      goal,
      startsOn: days[0],
      days: Math.max(1, Math.min(PLAN_MAX_DAYS, daysBetween(days[0]!, days.at(-1)!) + 1)),
      channels: [...new Set(items.map((i) => i.channel))],
      items,
    });
    if (parsed.success) out.push(parsed.data);
  }
  return out.slice(0, 50);
}

const ALIGN = new Set(["left", "center", "right"]);

/** One block of the old designer as today's block, or nothing for a kind it no longer has. */
function emailBlock(raw: Record<string, unknown>, i: number): EmailBlock[] {
  const type = str(raw.type) as EmailBlockType;
  if (!EMAIL_BLOCK_TYPES.includes(type)) return [];
  const block: EmailBlock = { id: `kept${i}`, type };
  if (typeof raw.text === "string") block.text = fromStudioTokens(raw.text).slice(0, 2000);
  if (typeof raw.href === "string") block.href = raw.href.slice(0, 500);
  if (typeof raw.src === "string") block.src = raw.src.slice(0, 500);
  if (ALIGN.has(str(raw.align))) block.align = str(raw.align) as EmailBlock["align"];
  if (raw.level === 1 || raw.level === 2 || raw.level === 3) block.level = raw.level;
  if (typeof raw.height === "number")
    block.height = Math.round(Math.max(8, Math.min(96, raw.height)));
  if (typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color)) block.color = raw.color;
  if (typeof raw.left === "string") block.left = fromStudioTokens(raw.left).slice(0, 2000);
  if (typeof raw.right === "string") block.right = fromStudioTokens(raw.right).slice(0, 2000);
  return [block];
}

const readable = (metaName: string) => {
  const words = metaName.replace(/_+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The browser's SMS, WhatsApp and email templates as template inputs (templates/types.ts), its
 * tags turned into merge fields. WhatsApp's numbered {{1}} take the sample written for them.
 */
export function keptTemplates(read: ReadKept): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const raw of arr(json(read("messages"))).map(obj)) {
    const channel =
      str(raw.channel) === "whatsapp" ? TemplateChannel.WHATSAPP : TemplateChannel.SMS;
    const name = cut(raw.name, 80);
    const body = fromStudioTokens(str(raw.body)).trim();
    if (name && body) out.push(draftInput(blankDraft(channel, { name, body })));
  }
  for (const raw of arr(json(read("emails"))).map(obj)) {
    const name = cut(raw.name, 80);
    const style = obj(raw.style);
    const blocks = arr(raw.blocks).map(obj).flatMap(emailBlock).slice(0, 40);
    if (!name || !blocks.length) continue;
    const font = str(style.font);
    const design: EmailDesign = {
      style: {
        backdrop: hexOr(style.backdrop, DEFAULT_STYLE.backdrop),
        canvas: hexOr(style.canvas, DEFAULT_STYLE.canvas),
        text: hexOr(style.text, DEFAULT_STYLE.text),
        accent: hexOr(style.accent, DEFAULT_STYLE.accent),
        font: font in FONTS ? (font as FontKey) : DEFAULT_STYLE.font,
      },
      blocks,
    };
    out.push(
      draftInput(
        blankDraft(TemplateChannel.EMAIL, {
          name,
          subject: name,
          design,
          body: designText(design),
        }),
      ),
    );
  }
  for (const raw of arr(json(read("whatsapp"))).map(obj)) {
    const samples = obj(raw.samples);
    const metaName = cut(raw.name, 60);
    const name = readable(metaName).slice(0, 80);
    const body = fromStudioTokens(
      str(raw.body).replace(/\{\{(\d+)\}\}/g, (_, n: string) => str(samples[n])),
    ).trim();
    if (!name || !body) continue;
    const category = str(raw.category);
    out.push(
      draftInput(
        blankDraft(TemplateChannel.WHATSAPP, {
          name,
          body,
          waName: /^[a-z0-9_]+$/.test(metaName) ? metaName : null,
          waCategory: category === "UTILITY" || category === "MARKETING" ? category : "",
        }),
      ),
    );
  }
  return out.slice(0, 200);
}

/** Everything the browser kept, ready to send; null when it kept nothing worth bringing. */
export function readKept(read: ReadKept): BringOver | null {
  const kit = keptKit(read);
  const plans = keptPlans(read);
  const templates = keptTemplates(read);
  if (!kit && !plans.length && !templates.length) return null;
  return { kit, plans, templates };
}

/** "a brand kit, 2 plans and 3 templates": what the offer to bring things over names. */
export function keptWords(kept: BringOver): string {
  const parts = [
    ...(kept.kit ? ["a brand kit"] : []),
    ...(kept.plans.length
      ? [`${kept.plans.length} ${kept.plans.length === 1 ? "plan" : "plans"}`]
      : []),
    ...(kept.templates.length
      ? [`${kept.templates.length} ${kept.templates.length === 1 ? "template" : "templates"}`]
      : []),
  ];
  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
    : (parts[0] ?? "");
}
