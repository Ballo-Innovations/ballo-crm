/**
 * Content studio (front end only): pure helpers for SMS length, merge tags, the email block
 * model and its HTML, and the offline content plan. Nothing here touches the database.
 */

export const SMS_SINGLE = 160;
export const SMS_PART = 153;

/** How many SMS a message is sent as: one up to 160 characters, then 153-character parts. */
export function smsParts(text: string): number {
  const n = [...text].length;
  if (n === 0) return 0;
  return n <= SMS_SINGLE ? 1 : Math.ceil(n / SMS_PART);
}

/** The message split the way the network splits it. */
export function smsChunks(text: string): string[] {
  const chars = [...text];
  if (chars.length <= SMS_SINGLE) return chars.length ? [text] : [];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += SMS_PART) out.push(chars.slice(i, i + SMS_PART).join(""));
  return out;
}

export type TokenGroup = "Contact" | "Location" | "Details";
export type Token = { key: string; label: string; group: TokenGroup; fallback: string };

export const TOKENS: Token[] = [
  { key: "name", label: "First name", group: "Contact", fallback: "there" },
  { key: "lastName", label: "Last name", group: "Contact", fallback: "" },
  { key: "email", label: "Email", group: "Contact", fallback: "" },
  { key: "phone", label: "Phone", group: "Contact", fallback: "" },
  { key: "company", label: "Company", group: "Contact", fallback: "your team" },
  { key: "city", label: "City", group: "Location", fallback: "your area" },
  { key: "province", label: "Province", group: "Location", fallback: "your province" },
  { key: "country", label: "Country", group: "Location", fallback: "Zambia" },
  { key: "source", label: "Source", group: "Details", fallback: "" },
  { key: "unsubscribeUrl", label: "Unsubscribe link", group: "Details", fallback: "" },
];

export const SAMPLE_CONTACT: Record<string, string> = {
  name: "Chipo",
  lastName: "Banda",
  email: "chipo@mbuzipay.co.zm",
  phone: "+260 97 000 0201",
  company: "Mbuzi Pay",
  city: "Lusaka",
  province: "Lusaka",
  country: "Zambia",
  source: "Trade fair",
  unsubscribeUrl: "https://bal.lo/u/x7",
};

// @key, @key|fallback or @key|"fallback with spaces"
const TOKEN_RE = /(?<![\w.])@([a-zA-Z]\w*(?:\.\w+)*)(?:\|(?:"([^"]*)"|([^\s,.!?;:]+)))?/g;

/** The tokens a message uses that the studio does not know. */
export function unknownTokens(text: string): string[] {
  const known = new Set(TOKENS.map((t) => t.key));
  const found = new Set<string>();
  for (const m of text.matchAll(TOKEN_RE)) {
    const key = m[1]!;
    if (!known.has(key)) found.add(key);
  }
  return [...found];
}

/** The message as one contact would read it. A missing value uses the fallback; unknown tokens stay. */
export function renderTokens(text: string, contact: Record<string, string>): string {
  const known = new Set(TOKENS.map((t) => t.key));
  return text.replace(TOKEN_RE, (whole, key: string, quoted?: string, bare?: string) => {
    if (!known.has(key)) return whole;
    const value = contact[key]?.trim();
    if (value) return value;
    const fallback = quoted ?? bare;
    return fallback ?? TOKENS.find((t) => t.key === key)?.fallback ?? "";
  });
}

/** A WhatsApp template name the way Meta wants it: lower case, digits and underscores. */
export function waName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

/** The {{n}} placeholders in a WhatsApp body, in order, each once. */
export function waVariables(body: string): number[] {
  const nums = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  return [...new Set(nums)].sort((a, b) => a - b);
}

/** Meta's checks before a body may be submitted. Empty list = ready. */
export function waProblems(name: string, body: string): string[] {
  const out: string[] = [];
  if (!name) out.push("Give the template a name.");
  if (!body.trim()) out.push("Write the message body.");
  if (body.length > 1024) out.push("Keep the body under 1,024 characters.");
  const vars = waVariables(body);
  if (vars.some((n, i) => n !== i + 1))
    out.push("Number the variables {{1}}, {{2}}, ... with no gaps.");
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(body))
    out.push("Meta rejects a body that starts or ends with a variable.");
  return out;
}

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
      return { id, type, text: "Hello @name", level: 1, align: "left" };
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

/** The whole email as an HTML document, with merge tags filled for `contact` when given. */
export function emailHtml(
  blocks: Block[],
  s: EmailStyle,
  contact?: Record<string, string>,
): string {
  const body = blocks.map((b) => blockHtml(b, s)).join("\n");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${s.backdrop};font-family:${FONTS[s.font]}"><table role="presentation" width="100%" style="background:${s.backdrop};padding:24px 12px"><tr><td align="center"><table role="presentation" width="100%" style="max-width:600px;background:${s.canvas};border-radius:16px;padding:32px 28px;text-align:left"><tr><td>${body}</td></tr></table></td></tr></table></body></html>`;
  return contact ? renderTokens(html, contact) : html;
}

// ---------- Content plan ----------

export type Channel = "sms" | "whatsapp" | "email";
export type PlanItem = {
  id: string;
  date: string;
  channel: Channel;
  moment: string;
  rationale: string;
  sample: string;
};

const MOMENTS = [
  ["Teaser", "Open the conversation before the main push so the offer is not a surprise."],
  ["Launch", "Say the offer plainly with one clear action."],
  ["Social proof", "Show who already uses it; trust moves B2B buyers more than discounts."],
  ["Reminder", "Short nudge to people who have not acted yet."],
  ["Last call", "Name the deadline. Urgency works best on the final touch."],
  ["Thank you", "Close the loop with people who acted, and ask for a referral."],
] as const;

/** A plan for `goal`: `count` touches spread across the days, rotating the chosen channels. */
export function buildPlan(opts: {
  goal: string;
  start: Date;
  days: number;
  count: number;
  channels: Channel[];
}): PlanItem[] {
  const channels = opts.channels.length ? opts.channels : (["sms"] as Channel[]);
  const count = Math.max(1, Math.min(20, Math.round(opts.count)));
  const step = count > 1 ? Math.max(0, opts.days - 1) / (count - 1) : 0;
  const goal = opts.goal.trim() || "our offer";
  return Array.from({ length: count }, (_, i) => {
    const [moment, rationale] =
      MOMENTS[Math.min(MOMENTS.length - 1, Math.floor((i / count) * MOMENTS.length))]!;
    const channel = channels[i % channels.length]!;
    const date = new Date(opts.start.getTime() + Math.round(i * step) * 86_400_000);
    return {
      id: `p${i}-${date.getTime()}`,
      date: date.toISOString().slice(0, 10),
      channel,
      moment,
      rationale,
      sample: sampleFor(moment, channel, goal),
    };
  });
}

function sampleFor(moment: string, channel: Channel, goal: string): string {
  const short = channel !== "email";
  switch (moment) {
    case "Teaser":
      return short
        ? `Hi @name, something new is coming for @company next week: ${goal}. Watch this space.`
        : `Hi @name,\n\nNext week we are launching ${goal}. We built it for teams like @company and wanted you to hear first.`;
    case "Launch":
      return short
        ? `@name, it's live: ${goal}. Reply YES and we'll call you today.`
        : `Hi @name,\n\n${goal} is live today. Here is what it means for @company, and how to start in five minutes.`;
    case "Social proof":
      return `@name, teams across @city already use ${goal}. Want to see how they set it up?`;
    case "Reminder":
      return `Quick reminder @name: ${goal}. Still interested? Reply and we'll sort it.`;
    case "Last call":
      return `Last day @name: ${goal} closes tonight. Reply now to keep your place.`;
    default:
      return `Thank you @name for joining ${goal}. Know someone who should too? Forward this.`;
  }
}
