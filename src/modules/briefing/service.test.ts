import { describe, expect, it } from "vitest";

import { TODAY_TAG } from "@/modules/campaigns/service";

import {
  acceptBriefing,
  activeItems,
  briefingFacts,
  briefingPrompt,
  onePerPerson,
  sinceYesterday,
  templateSummary,
  type BriefingItem,
} from "./service";

// E21-05: the daily briefing. Built by rules; Brutus only words it, and every word it uses must
// come from the facts, else the template is shown.

const item = (
  id: string,
  name: string,
  reason: string,
  kind: "lead" | "contact" = "contact",
): BriefingItem => ({
  key: `${kind}:${id}`,
  id,
  kind,
  name,
  detail: "",
  reason,
  tag: { label: "Renewal", tone: "ink" },
  href: `/x/${id}`,
  phone: null,
  taskSubject: { type: "account", id: `a-${id}` },
});

describe("sinceYesterday", () => {
  it("says what changed in plain words and leaves out what did not", () => {
    expect(sinceYesterday({ newLeads: 3, won: 1, checkIns: 0, messagesIn: 2 })).toEqual([
      "3 new leads",
      "1 won",
      "2 messages in",
    ]);
    expect(sinceYesterday({ newLeads: 0, won: 0, checkIns: 0, messagesIn: 0 })).toEqual([]);
  });

  it("uses the organisation's words", () => {
    expect(
      sinceYesterday(
        { newLeads: 1, won: 2, checkIns: 14, messagesIn: 0 },
        {
          lead: { one: "Trialist", many: "Trialists" },
          deal: { one: "Registration", many: "Registrations" },
        },
      ),
    ).toEqual(["1 new trialist", "2 registrations won", "14 check-ins"]);
  });
});

describe("activeItems", () => {
  const now = new Date("2026-12-07T08:00:00Z");
  const items = [
    item("1", "Ruth Mwansa", "Renews soon"),
    item("2", "John Banda", "Stopped coming"),
  ];

  it("hides what was snoozed until later or dismissed for good, and brings back what woke up", () => {
    expect(
      activeItems(
        items,
        [{ itemKey: "contact:1", until: new Date("2026-12-08T00:00:00Z") }],
        now,
      ).map((i) => i.id),
    ).toEqual(["2"]);
    expect(
      activeItems(items, [{ itemKey: "contact:2", until: null }], now).map((i) => i.id),
    ).toEqual(["1"]);
    expect(
      activeItems(
        items,
        [{ itemKey: "contact:1", until: new Date("2026-12-06T00:00:00Z") }],
        now,
      ).map((i) => i.id),
    ).toEqual(["1", "2"]);
  });
});

describe("briefing wording", () => {
  const facts = briefingFacts(
    [
      item("1", "Ruth Mwansa", "Contract renews 12 Dec"),
      item("2", "John Banda", "Stopped coming to services"),
    ],
    ["3 new leads"],
  );

  it("has a template that names the first people and counts the rest", () => {
    expect(templateSummary(facts)).toBe(
      "Start with Ruth Mwansa (contract renews 12 Dec) and John Banda (stopped coming to services). Since yesterday: 3 new leads.",
    );
    expect(templateSummary(briefingFacts([], []))).toBe("Nothing needs you today.");
  });

  it("accepts a reply that only uses the facts", () => {
    expect(
      acceptBriefing(
        "Ruth Mwansa renews on 12 Dec, so call her first. John Banda has stopped coming.",
        facts,
      ).ok,
    ).toBe(true);
  });

  it("refuses a reply with a number the facts do not have", () => {
    expect(acceptBriefing("You have 7 renewals today. Call Ruth Mwansa first.", facts).ok).toBe(
      false,
    );
  });

  it("asks Brutus to word only these facts", () => {
    const p = briefingPrompt(facts, "Church");
    expect(p).toContain("Ruth Mwansa: Contract renews 12 Dec");
    expect(p).toContain("3 new leads");
    expect(p).toContain("church");
  });
});

describe("pronouns in the briefing (George, 2026-12-08)", () => {
  const people = (name: string) =>
    briefingFacts(
      [
        {
          key: "contact:1",
          id: "1",
          kind: "contact",
          name,
          detail: "",
          reason: "Renewal next month",
          tag: { label: "Renewal", tone: "ink" },
          href: "/",
          phone: null,
          taskSubject: { type: "account", id: "a" },
        },
      ],
      [],
    );
  it("tells Brutus the pronoun, or to use the name", () => {
    expect(briefingPrompt(people("Moses Sakala"), "Business")).toContain(
      "Moses Sakala: Renewal next month (refer to him as he/his)",
    );
    expect(briefingPrompt(people("Bwalya Phiri"), "Business")).toContain("no gendered pronoun");
  });
  it("falls back when Brutus uses a pronoun the name does not support", () => {
    expect(
      acceptBriefing("Call Moses Sakala, his renewal is next month.", people("Moses Sakala")).ok,
    ).toBe(true);
    expect(
      acceptBriefing("Call Moses Sakala, her renewal is next month.", people("Moses Sakala")),
    ).toEqual({ ok: false, reason: "pronoun not inferred" });
    expect(
      acceptBriefing("Call Bwalya Phiri, his renewal is next month.", people("Bwalya Phiri")).ok,
    ).toBe(false);
    expect(templateSummary(people("Moses Sakala"))).not.toMatch(/\b(his|her|he|she)\b/);
  });
});

// Page review: lime is never a status. A tag on today's list is solid ink, red for a risk, or
// soft; "Closing" and "Stalled" were lime.
describe("today's tags", () => {
  it("are never lime", () => {
    const tones = [...new Set(Object.values(TODAY_TAG).map((t) => t.tone))].sort();
    expect(tones).toEqual(["danger", "ink", "soft"]);
    expect(TODAY_TAG.closing_deals).toEqual({ label: "Closing", tone: "ink" });
    expect(TODAY_TAG.stalled_deals).toEqual({ label: "Stalled", tone: "ink" });
  });
});

// Page review: "Lewis Chanda" was on today's list twice. In the demo they were two people with
// one name (the seed now gives every contact their own name); a person entered twice, with the
// same name and the same phone, or the same name at the same account, is shown once.
describe("one row per person", () => {
  const person = (
    id: string,
    name: string,
    phone: string | null,
    account: string,
  ): BriefingItem => ({
    ...item(id, name, "Renewal in 30 days"),
    phone,
    taskSubject: { type: "account", id: account },
  });

  it("keeps the first of the same name and phone, written either way", () => {
    const list = onePerPerson([
      person("c1", "Lewis Chanda", "+260 97 123 4567", "acc-1"),
      person("c2", "lewis  chanda", "+260971234567", "acc-2"),
    ]);
    expect(list.map((i) => i.id)).toEqual(["c1"]);
  });

  it("keeps the first of the same name at the same account", () => {
    const list = onePerPerson([
      person("c1", "Lewis Chanda", null, "acc-1"),
      person("c2", "Lewis Chanda", "+260971234567", "acc-1"),
    ]);
    expect(list.map((i) => i.id)).toEqual(["c1"]);
  });

  it("keeps two people who only share a name", () => {
    const list = onePerPerson([
      person("c1", "Lewis Chanda", "+260971234567", "acc-1"),
      person("c2", "Lewis Chanda", "+260955000111", "acc-2"),
      person("c3", "Mary Phiri", "+260971234567", "acc-1"),
    ]);
    expect(list.map((i) => i.id)).toEqual(["c1", "c2", "c3"]);
  });
});
