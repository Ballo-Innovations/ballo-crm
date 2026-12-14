import { describe, expect, it } from "vitest";

import {
  BLOCK_LABEL,
  type BlockType,
  DEFAULT_STYLE,
  blockHtml,
  buildPlan,
  emailHtml,
  newBlock,
  renderTokens,
  smsChunks,
  smsParts,
  unknownTokens,
  waName,
  waProblems,
  waVariables,
} from "./service";

describe("SMS length", () => {
  it("is one SMS up to 160 characters, then 153-character parts", () => {
    expect(smsParts("")).toBe(0);
    expect(smsParts("a".repeat(160))).toBe(1);
    expect(smsParts("a".repeat(161))).toBe(2);
    expect(smsParts("a".repeat(306))).toBe(2);
    expect(smsParts("a".repeat(307))).toBe(3);
    expect(smsChunks("a".repeat(161)).map((c) => c.length)).toEqual([153, 8]);
  });
});

describe("merge tags", () => {
  it("fills known tags, uses the fallback when a value is missing, and leaves unknown ones", () => {
    const text = 'Hi @name, see you in @city|"your town". Ask @boss.';
    expect(renderTokens(text, { name: "Chipo" })).toBe(
      "Hi Chipo, see you in your town. Ask @boss.",
    );
    expect(renderTokens("Hi @name", {})).toBe("Hi there");
    expect(unknownTokens(text)).toEqual(["boss"]);
  });

  it("does not treat an email address as a tag", () => {
    expect(unknownTokens("write to sales@mbuzipay.co.zm")).toEqual([]);
    expect(renderTokens("sales@mbuzipay.co.zm", { name: "x" })).toBe("sales@mbuzipay.co.zm");
  });
});

describe("WhatsApp templates", () => {
  it("names, numbers and checks a body the way Meta wants", () => {
    expect(waName("Order Ready!  v2")).toBe("order_ready_v2");
    expect(waVariables("Hi {{1}}, order {{2}} for {{1}}")).toEqual([1, 2]);
    expect(waProblems("ok", "Your order {{1}} is ready.")).toEqual([]);
    expect(waProblems("ok", "Hi {{2}} there")).toContain(
      "Number the variables {{1}}, {{2}}, ... with no gaps.",
    );
    expect(waProblems("ok", "{{1}} is ready")).toContain(
      "Meta rejects a body that starts or ends with a variable.",
    );
  });
});

describe("email HTML", () => {
  it("escapes text, refuses unsafe links and fills tags for the preview", () => {
    const blocks = [
      { ...newBlock("text"), text: "<b>@name</b>" },
      { ...newBlock("button"), href: "javascript:alert(1)" },
    ];
    const html = emailHtml(blocks, DEFAULT_STYLE, { name: "Chipo" });
    expect(html).toContain("&lt;b&gt;Chipo&lt;/b&gt;");
    expect(html).toContain('href="#"');
    expect(html).not.toContain("javascript:");
  });
});

describe("content plan", () => {
  it("spreads the touches over the days and rotates the channels", () => {
    const plan = buildPlan({
      goal: "Fibre for traders",
      start: new Date("2026-12-10T00:00:00Z"),
      days: 14,
      count: 4,
      channels: ["sms", "email"],
    });
    expect(plan.map((p) => p.date)).toEqual([
      "2026-12-10",
      "2026-12-14",
      "2026-12-19",
      "2026-12-23",
    ]);
    expect(plan.map((p) => p.channel)).toEqual(["sms", "email", "sms", "email"]);
    expect(plan[0]!.sample).toContain("Fibre for traders");
  });
});

describe("SMS chunks", () => {
  it("is nothing for an empty message and one piece up to 160 characters", () => {
    expect(smsChunks("")).toEqual([]);
    expect(smsChunks("hello")).toEqual(["hello"]);
    expect(smsChunks("a".repeat(307)).map((c) => c.length)).toEqual([153, 153, 1]);
  });
});

describe("merge tag fallbacks", () => {
  it("prefers the written fallback, bare or quoted, over the built-in one", () => {
    expect(renderTokens("Hi @name|friend", {})).toBe("Hi friend");
    expect(renderTokens('Hi @name|"dear customer"', {})).toBe("Hi dear customer");
    expect(renderTokens("Hi @name|friend", { name: "  " })).toBe("Hi friend");
  });

  it("leaves a tag with no value and no fallback empty", () => {
    expect(renderTokens("Call @phone", {})).toBe("Call ");
  });

  it("names each unknown tag once", () => {
    expect(unknownTokens("@boss and @boss and @team")).toEqual(["boss", "team"]);
  });
});

describe("WhatsApp checks", () => {
  it("asks for a name and a body", () => {
    expect(waProblems("", "  ")).toEqual(["Give the template a name.", "Write the message body."]);
  });

  it("refuses a body over 1,024 characters", () => {
    expect(waProblems("ok", "a".repeat(1025))).toEqual(["Keep the body under 1,024 characters."]);
    expect(waProblems("ok", "a".repeat(1024))).toEqual([]);
  });

  it("refuses a body that ends with a variable", () => {
    expect(waProblems("ok", "Your code is {{1}}")).toEqual([
      "Meta rejects a body that starts or ends with a variable.",
    ]);
  });

  it("trims a name to 60 characters with no underscores at the ends", () => {
    expect(waName("  --Hello World--  ")).toBe("hello_world");
    expect(waName("a".repeat(80))).toHaveLength(60);
    expect(waVariables("no variables here")).toEqual([]);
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

  it("leaves merge tags alone when there is no contact to fill them from", () => {
    const html = emailHtml([newBlock("heading")], DEFAULT_STYLE);
    expect(html).toContain("Hello @name");
    expect(html).toContain("font-family:Helvetica, Arial, sans-serif");
  });
});

describe("content plan edges", () => {
  const start = new Date("2026-12-10T00:00:00Z");

  it("falls back to SMS, one touch and a plain goal", () => {
    const plan = buildPlan({ goal: "  ", start, days: 7, count: 0, channels: [] });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ date: "2026-12-10", channel: "sms", moment: "Teaser" });
    expect(plan[0]!.sample).toContain("our offer");
  });

  it("caps a plan at twenty touches and walks through every moment", () => {
    const plan = buildPlan({ goal: "Fibre", start, days: 30, count: 50, channels: ["email"] });
    expect(plan).toHaveLength(20);
    expect([...new Set(plan.map((p) => p.moment))]).toEqual([
      "Teaser",
      "Launch",
      "Social proof",
      "Reminder",
      "Last call",
      "Thank you",
    ]);
    expect(plan.every((p) => p.sample.includes("Fibre"))).toBe(true);
    expect(plan[0]!.sample).toContain("\n\n");
  });

  it("writes the short wording for SMS and WhatsApp", () => {
    const plan = buildPlan({ goal: "Fibre", start, days: 12, count: 6, channels: ["whatsapp"] });
    expect(plan[0]!.sample).toContain("Watch this space.");
    expect(plan[1]!.sample).toContain("Reply YES");
    expect(plan[5]!.sample).toContain("Thank you @name");
  });
});
