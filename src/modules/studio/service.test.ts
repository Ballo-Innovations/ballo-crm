import { describe, expect, it } from "vitest";

import {
  DEFAULT_STYLE,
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
