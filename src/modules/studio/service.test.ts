import { TemplateChannel } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  BLOCK_LABEL,
  type BlockType,
  DEFAULT_STYLE,
  addDays,
  blockHtml,
  brandForDraft,
  brandKey,
  buildPlan,
  daysBetween,
  emailHtml,
  kitFilled,
  newBlock,
  planIcs,
  putAt,
  readBrandKit,
  snapshotOf,
  tonesOf,
} from "./service";
import {
  EMPTY_BRAND_KIT,
  brandKitSchema,
  planInputSchema,
  planSnapshotSchema,
  type BrandKit,
  type PlanRow,
} from "./types";

const { SMS, EMAIL, WHATSAPP } = TemplateChannel;

describe("email HTML", () => {
  it("escapes text and refuses unsafe links", () => {
    const blocks = [
      { ...newBlock("text"), text: "<b>{{contact_first_name}}</b>" },
      { ...newBlock("button"), href: "javascript:alert(1)" },
    ];
    const html = emailHtml(blocks, DEFAULT_STYLE);
    expect(html).toContain("&lt;b&gt;{{contact_first_name}}&lt;/b&gt;");
    expect(html).toContain('href="#"');
    expect(html).not.toContain("javascript:");
  });
});

describe("content plan", () => {
  it("spreads the messages over the days and rotates the channels", () => {
    const plan = buildPlan({
      goal: "Fibre for traders",
      startsOn: "2026-12-10",
      days: 14,
      count: 4,
      channels: [SMS, EMAIL],
    });
    expect(plan.map((p) => p.sendOn)).toEqual([
      "2026-12-10",
      "2026-12-14",
      "2026-12-19",
      "2026-12-23",
    ]);
    expect(plan.map((p) => p.channel)).toEqual([SMS, EMAIL, SMS, EMAIL]);
    expect(plan.map((p) => p.position)).toEqual([0, 1, 2, 3]);
    expect(plan[0]!.body).toContain("Fibre for traders");
  });

  it("writes merge fields where a person's details go, never the old @ tags", () => {
    const plan = buildPlan({
      goal: "Fibre",
      startsOn: "2026-12-10",
      days: 12,
      count: 6,
      channels: [SMS, WHATSAPP, EMAIL],
    });
    for (const p of plan) {
      expect(p.body).toContain("{{contact_first_name}}");
      expect(p.body).not.toMatch(/@\w/);
    }
    expect(plan[0]!.body).toContain("{{company}}");
  });

  it("gives an email a subject and an SMS or WhatsApp message none", () => {
    const plan = buildPlan({
      goal: "fibre for traders",
      startsOn: "2026-12-10",
      days: 30,
      count: 6,
      channels: [EMAIL, SMS],
    });
    expect(plan[0]).toMatchObject({ channel: EMAIL, moment: "Teaser" });
    expect(plan[0]!.subject).toBe("Something new is coming for {{company}}");
    expect(plan[1]).toMatchObject({ channel: SMS, subject: "" });
    expect(plan[2]).toMatchObject({ channel: EMAIL, moment: "Social proof" });
    expect(plan[2]!.subject).toBe("How others use fibre for traders");
    expect(plan.filter((p) => p.channel === EMAIL).every((p) => p.subject)).toBe(true);
  });

  it("counts days in UTC, across a month and a year", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(daysBetween("2027-01-02", "2027-01-02")).toBe(0);
  });

  it("checks what a plan is made from", () => {
    const ok = planInputSchema.safeParse({
      goal: " Fibre ",
      startsOn: "2026-12-10",
      days: "14",
      count: 6,
      channels: [SMS],
    });
    expect(ok.success && ok.data).toMatchObject({ goal: "Fibre", days: 14 });
    const bad = planInputSchema.safeParse({
      goal: " ",
      startsOn: "10/12/2026",
      days: 120,
      count: 0,
      channels: [],
    });
    expect(bad.success).toBe(false);
    const messages = bad.error?.issues.map((i) => i.message) ?? [];
    expect(messages).toEqual(
      expect.arrayContaining([
        "Say what the campaign is for.",
        "Pick the first day.",
        "Spread it over 1 to 90 days.",
        "Plan 1 to 20 messages.",
        "Pick at least one channel.",
      ]),
    );
    expect(
      planInputSchema.safeParse({
        goal: "x",
        startsOn: "2026-12-10",
        days: 1,
        count: 1,
        channels: [SMS, SMS],
      }).success,
    ).toBe(false);
  });
});

describe("a deleted plan", () => {
  it("goes back with the same ids and its template links", () => {
    const plan: PlanRow = {
      id: "plan1",
      goal: "Fibre",
      startsOn: "2026-12-10",
      days: 7,
      channels: [SMS, EMAIL],
      createdById: "u1",
      createdBy: "Mutale Bwalya",
      createdAt: "2026-12-01T08:00:00.000Z",
      items: [
        {
          id: "i1",
          position: 0,
          sendOn: "2026-12-10",
          channel: SMS,
          moment: "Teaser",
          rationale: "Open",
          subject: "",
          body: "Hi {{contact_first_name}}",
          template: { id: "t1", name: "Teaser: Fibre" },
        },
        {
          id: "i2",
          position: 1,
          sendOn: "2026-12-16",
          channel: EMAIL,
          moment: "Launch",
          rationale: "Say it",
          subject: "Live",
          body: "Hi",
          template: null,
        },
      ],
    };
    const snap = snapshotOf(plan);
    expect(snap).toEqual({
      id: "plan1",
      goal: "Fibre",
      startsOn: "2026-12-10",
      days: 7,
      channels: [SMS, EMAIL],
      items: [
        {
          id: "i1",
          sendOn: "2026-12-10",
          channel: SMS,
          moment: "Teaser",
          rationale: "Open",
          subject: "",
          body: "Hi {{contact_first_name}}",
          templateId: "t1",
        },
        {
          id: "i2",
          sendOn: "2026-12-16",
          channel: EMAIL,
          moment: "Launch",
          rationale: "Say it",
          subject: "Live",
          body: "Hi",
          templateId: null,
        },
      ],
    });
    expect(planSnapshotSchema.safeParse(snap).success).toBe(true);
  });
});

describe("calendar file", () => {
  const now = new Date("2026-12-16T08:30:00.000Z");
  const item = {
    id: "it1",
    sendOn: "2026-12-31",
    channelLabel: "SMS",
    moment: "Launch",
    subject: "",
    text: "Hi [First name], it's live; reply YES, today.",
  };

  it("makes one all-day reminder per message, ending the next day", () => {
    const ics = planIcs(
      "Fibre for traders",
      [item, { ...item, id: "it2", sendOn: "2027-01-02" }],
      now,
    );
    const lines = ics.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(2);
    expect(lines).toContain("DTSTART;VALUE=DATE:20261231");
    expect(lines).toContain("DTEND;VALUE=DATE:20270101");
    expect(lines).toContain("UID:it1@ballocrm");
    expect(lines).toContain("DTSTAMP:20261216T083000Z");
    expect(lines).toContain("SUMMARY:Send the launch SMS for Fibre for traders");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("escapes commas, semicolons and line breaks, and folds long lines", () => {
    const ics = planIcs(
      "Fibre",
      [{ ...item, channelLabel: "Email", subject: "Big news", text: `${"word ".repeat(30)}end` }],
      now,
    );
    expect(ics).toContain("DESCRIPTION:Subject: Big news\\n\\n");
    const simple = planIcs("Fibre", [item], now);
    expect(simple).toContain("it's live\\; reply YES\\, today.");
    for (const line of ics.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.split("\r\n").some((l) => l.startsWith(" "))).toBe(true);
    expect(ics.replace(/\r\n /g, "")).toContain(`${"word ".repeat(30)}end`);
  });
});

const kit = (over: Partial<BrandKit> = {}): BrandKit => ({ ...EMPTY_BRAND_KIT, ...over });

describe("brand kit", () => {
  it("reads a stored kit back, and starts empty when there is none or it no longer reads", () => {
    expect(readBrandKit(null)).toEqual(EMPTY_BRAND_KIT);
    expect(readBrandKit({ colours: "red" })).toEqual(EMPTY_BRAND_KIT);
    const saved = kit({ tagline: "Connecting Zambia", tones: ["Warm"] });
    expect(readBrandKit(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it("refuses a colour that is not a hex code and a link that is not a web address", () => {
    const bad = brandKitSchema.safeParse(
      kit({
        colours: { ...EMPTY_BRAND_KIT.colours, primary: "red" },
        products: [{ id: "p1", name: "Fibre", description: "", price: "", link: "ftp://x" }],
      }),
    );
    expect(bad.error?.issues.map((i) => i.message)).toEqual([
      "Use a colour like #1a73e8.",
      "Use a web address that starts with https://",
    ]);
  });

  it("measures how much of the profile is filled in", () => {
    expect(kitFilled(EMPTY_BRAND_KIT)).toBe(0);
    expect(kitFilled(kit({ tagline: "x", tones: ["Warm"] }))).toBe(29);
    expect(
      kitFilled(
        kit({
          tagline: "x",
          value: "x",
          tones: ["Warm"],
          customers: "x",
          headingFont: "x",
          bodyFont: "x",
          avoidWords: ["cheap"],
        }),
      ),
    ).toBe(100);
  });

  it("keeps only the known tones, in order, each once", () => {
    expect(tonesOf("direct, Friendly, Loud, friendly")).toEqual(["Friendly", "Direct"]);
    expect(tonesOf("")).toEqual([]);
  });

  it("puts an item back where it was, without a second copy", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    expect(putAt([a, c], b, 1)).toEqual([a, b, c]);
    expect(putAt([a, b], b, 0)).toEqual([b, a]);
    expect(putAt([a], c)).toEqual([c, a]);
    expect(putAt([a], c, 9)).toEqual([a, c]);
  });

  it("gives Brutus only what was filled in: facts to use and words to avoid", () => {
    expect(brandForDraft(EMPTY_BRAND_KIT)).toEqual({ facts: [], avoid: [] });
    const b = brandForDraft(
      kit({
        tagline: "Fast fibre",
        tones: ["Friendly", "Direct"],
        avoidWords: ["cheap", "guaranteed"],
        products: [
          { id: "p", name: "Fibre 100", price: "K4,500 a month", description: "", link: "" },
        ],
        good: [{ id: "g", text: "Hi, 1 Gbps for K4,500.", why: "Led with the price" }],
        bad: [{ id: "x", text: "CHEAPEST DEAL!!!", why: "Shouting" }],
      }),
    );
    expect(b.facts).toEqual([
      "Tagline: Fast fibre",
      "Tone of voice: Friendly, Direct",
      "Product: Fibre 100, K4,500 a month",
      "A message that worked: Hi, 1 Gbps for K4,500. (Led with the price)",
    ]);
    expect(b.avoid).toEqual([
      "Never use these words: cheap, guaranteed",
      "Do not write like this: CHEAPEST DEAL!!! (Shouting)",
    ]);
  });

  it("shortens long words for Brutus and leaves out what is blank", () => {
    const long = "x".repeat(400);
    const b = brandForDraft(
      kit({
        value: long,
        customers: "Banks",
        products: [{ id: "p", name: "Colocation", price: "", description: long, link: "" }],
        good: [{ id: "g", text: "Short and kind.", why: "" }],
        bad: [{ id: "b", text: long, why: "" }],
      }),
    );
    expect(b.facts[0]).toBe(`What we offer: ${"x".repeat(299)}...`);
    expect(b.facts[1]).toBe("Who we serve: Banks");
    expect(b.facts[2]).toBe(`Product: Colocation. ${"x".repeat(159)}...`);
    expect(b.facts[3]).toBe("A message that worked: Short and kind.");
    expect(b.avoid).toEqual([`Do not write like this: ${"x".repeat(299)}...`]);
  });

  it("fingerprints the kit's lines so a changed kit asks Brutus again", () => {
    const one = brandForDraft(kit({ tagline: "Fast fibre" }));
    const two = brandForDraft(kit({ tagline: "Faster fibre" }));
    expect(brandKey(one)).toBe(brandKey(brandForDraft(kit({ tagline: "Fast fibre" }))));
    expect(brandKey(one)).not.toBe(brandKey(two));
    expect(brandKey({ facts: [], avoid: [] })).toBe("");
  });
});

describe("email blocks", () => {
  const TYPES = Object.keys(BLOCK_LABEL) as BlockType[];

  it("starts every kind of block with its own id and type", () => {
    const made = TYPES.map((type) => newBlock(type));
    expect(made.map((b) => b.type)).toEqual(TYPES);
    expect(new Set(made.map((b) => b.id)).size).toBe(TYPES.length);
  });

  it("writes each kind of block as HTML", () => {
    for (const type of TYPES) {
      expect(blockHtml(newBlock(type), DEFAULT_STYLE).length).toBeGreaterThan(0);
    }
  });

  it("sizes a heading by its level and keeps line breaks", () => {
    const base = { ...newBlock("heading"), text: "One\nTwo" };
    expect(blockHtml({ ...base, level: 1 }, DEFAULT_STYLE)).toContain("font-size:28px");
    expect(blockHtml({ ...base, level: 2 }, DEFAULT_STYLE)).toContain("<h2 ");
    expect(blockHtml({ ...base, level: 2 }, DEFAULT_STYLE)).toContain("font-size:22px");
    expect(blockHtml({ ...base, level: 3 }, DEFAULT_STYLE)).toContain("font-size:18px");
    expect(blockHtml({ ...base, level: undefined }, DEFAULT_STYLE)).toContain("<h1 ");
    expect(blockHtml(base, DEFAULT_STYLE)).toContain("One<br>Two");
  });

  it("colours a button with its own colour, or the accent", () => {
    const button = { ...newBlock("button"), text: 'Say "hi"', href: "mailto:hello@example.test" };
    const html = blockHtml(button, { ...DEFAULT_STYLE, accent: "#123456" });
    expect(html).toContain("background:#123456");
    expect(html).toContain('href="mailto:hello@example.test"');
    expect(html).toContain("Say &quot;hi&quot;");
    expect(blockHtml({ ...button, color: "#abcdef" }, DEFAULT_STYLE)).toContain(
      "background:#abcdef",
    );
    expect(blockHtml({ ...button, href: undefined }, DEFAULT_STYLE)).toContain('href="#"');
  });

  it("shows a placeholder until an image has an address", () => {
    const image = newBlock("image");
    expect(blockHtml(image, DEFAULT_STYLE)).not.toContain("<img");
    expect(blockHtml({ ...image, text: "" }, DEFAULT_STYLE)).toContain(">Image<");
    const withSrc = blockHtml(
      { ...image, src: "https://www.example.test/a.png", text: "Our shop" },
      DEFAULT_STYLE,
    );
    expect(withSrc).toContain('<img src="https://www.example.test/a.png" alt="Our shop"');
    expect(blockHtml({ ...image, src: "data:x", text: undefined }, DEFAULT_STYLE)).toContain(
      'src="#" alt=""',
    );
  });

  it("uses the spacer height, both columns and each social name", () => {
    expect(blockHtml({ ...newBlock("spacer"), height: 40 }, DEFAULT_STYLE)).toContain(
      "height:40px",
    );
    expect(blockHtml({ ...newBlock("spacer"), height: undefined }, DEFAULT_STYLE)).toContain(
      "height:24px",
    );
    const columns = blockHtml({ ...newBlock("columns"), left: "A&B", right: "C" }, DEFAULT_STYLE);
    expect(columns).toContain("A&amp;B");
    expect(columns).toContain(">C</td>");
    const social = blockHtml({ ...newBlock("social"), text: "Facebook, , X" }, DEFAULT_STYLE);
    expect(social.match(/<span/g)).toHaveLength(2);
    expect(blockHtml(newBlock("divider"), DEFAULT_STYLE)).toContain("<hr");
  });

  it("keeps a custom HTML block as written, and copes with blocks that have no text", () => {
    expect(blockHtml({ ...newBlock("html"), text: "<i>x</i>" }, DEFAULT_STYLE)).toBe("<i>x</i>");
    for (const type of TYPES) {
      const bare = { id: "b1", type };
      expect(typeof blockHtml(bare, DEFAULT_STYLE)).toBe("string");
    }
    expect(blockHtml({ id: "b1", type: "html" }, DEFAULT_STYLE)).toBe("");
  });

  it("leaves merge fields for the sender to fill", () => {
    const html = emailHtml([newBlock("heading")], DEFAULT_STYLE);
    expect(html).toContain("Hello {{contact_first_name}}");
    expect(html).toContain("font-family:Helvetica, Arial, sans-serif");
  });
});

describe("content plan edges", () => {
  const startsOn = "2026-12-10";

  it("falls back to SMS, one message and a plain goal", () => {
    const plan = buildPlan({ goal: "  ", startsOn, days: 7, count: 0, channels: [] });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ sendOn: "2026-12-10", channel: SMS, moment: "Teaser" });
    expect(plan[0]!.body).toContain("our offer");
  });

  it("caps a plan at twenty messages and walks through every moment", () => {
    const plan = buildPlan({ goal: "Fibre", startsOn, days: 30, count: 50, channels: [EMAIL] });
    expect(plan).toHaveLength(20);
    expect([...new Set(plan.map((p) => p.moment))]).toEqual([
      "Teaser",
      "Launch",
      "Social proof",
      "Reminder",
      "Last call",
      "Thank you",
    ]);
    expect(plan.every((p) => p.body.includes("Fibre"))).toBe(true);
    expect(plan[0]!.body).toContain("\n\n");
  });

  it("writes the short wording for SMS and WhatsApp", () => {
    const plan = buildPlan({ goal: "Fibre", startsOn, days: 12, count: 6, channels: [WHATSAPP] });
    expect(plan[0]!.body).toContain("Watch this space.");
    expect(plan[1]!.body).toContain("Reply YES");
    expect(plan[5]!.body).toContain("Thank you {{contact_first_name}}");
  });
});
