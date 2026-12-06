import { describe, expect, it } from "vitest";

import {
  numberVariables,
  parseTemplateList,
  toMetaTemplate,
  waNameFor,
  waProblems,
} from "./whatsapp";

const base = {
  name: "Renewal reminder",
  waName: null,
  waCategory: "UTILITY",
  language: "en",
  body: "Hi {{contact_first_name}}, {{company}}'s contract renews on {{renewal_date}}. Shall we review it?",
  waHeader: null,
  waFooter: "Reply STOP to opt out",
  waButtons: [{ type: "QUICK_REPLY" as const, text: "Yes, call me" }],
};

describe("WhatsApp templates", () => {
  it("names a template the way Meta accepts", () => {
    expect(waNameFor("Renewal reminder (WhatsApp)!")).toBe("renewal_reminder_whatsapp");
  });

  it("numbers the fields and keeps the field behind each number", () => {
    expect(numberVariables("Hi {{a}} and {{b}}, bye {{a}}.")).toEqual({
      text: "Hi {{1}} and {{2}}, bye {{1}}.",
      variables: ["a", "b"],
    });
  });

  it("builds Meta's shape with examples", () => {
    const t = toMetaTemplate(base);
    expect(t.name).toBe("renewal_reminder");
    expect(t.category).toBe("UTILITY");
    expect(t.variables).toEqual(["contact_first_name", "company", "renewal_date"]);
    const body = t.components.find((c) => c.type === "BODY");
    expect(body).toMatchObject({
      text: "Hi {{1}}, {{2}}'s contract renews on {{3}}. Shall we review it?",
    });
    expect(t.components.map((c) => c.type)).toEqual(["BODY", "FOOTER", "BUTTONS"]);
  });

  it("lists what Meta would refuse", () => {
    expect(waProblems(base)).toEqual([]);
    const p = waProblems({
      ...base,
      body: "{{company}} renews",
      waCategory: null,
      waFooter: "Hi {{company}}",
    });
    expect(p.join(" ")).toMatch(/starts or ends with a field/);
    expect(p.join(" ")).toMatch(/footer cannot have a field/);
    expect(p.join(" ")).toMatch(/category/);
  });

  it("reads BalloAds' template list in its usual shapes", () => {
    expect(
      parseTemplateList({
        data: [
          { name: "a", status: "APPROVED" },
          {
            name: "b",
            status: "rejected",
            rejected_reason: "Promotional content in a utility template",
          },
          { name: "c", status: "IN_APPEAL" },
        ],
      }),
    ).toEqual([
      { name: "a", status: "APPROVED", reason: null },
      { name: "b", status: "REJECTED", reason: "Promotional content in a utility template" },
      { name: "c", status: "PENDING", reason: null },
    ]);
    expect(parseTemplateList(null)).toEqual([]);
  });
});
