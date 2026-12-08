import { CommitteeRole } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { checkFacts } from "@/modules/intelligence/narrative/service";

import {
  ROLE_MESSAGING,
  briefFacts,
  briefFallbackMessage,
  briefPrompt,
  memberBrief,
  type BriefInput,
} from "./service";

// Role briefs: each member of a buying committee gets messages, questions, an objection and a
// next step written for their role, adjusted by rules for stance and engagement.
const base: BriefInput = {
  role: "ECONOMIC_BUYER",
  stance: "NEUTRAL",
  engaged: true,
  firstName: "Ruth",
  accountName: "Kafue Foods",
  dealName: "Kafue Foods racks",
  productNames: ["Colocation"],
  missingRoles: [],
};

describe("the role messaging table", () => {
  it("covers every committee role, with three messages, two questions and proof kinds", () => {
    for (const role of Object.values(CommitteeRole)) {
      const r = ROLE_MESSAGING[role];
      expect(r.messages).toHaveLength(3);
      expect(r.questions).toHaveLength(2);
      expect(r.proof.length).toBeGreaterThan(0);
      expect(r.focus && r.ask && r.objection.says && r.objection.answer).toBeTruthy();
    }
  });

  it("speaks to different concerns for different roles", () => {
    const focuses = new Set(Object.values(ROLE_MESSAGING).map((r) => r.focus));
    expect(focuses.size).toBe(Object.values(CommitteeRole).length);
    expect(ROLE_MESSAGING.TECHNICAL_BUYER.proof[0]).toBe("DATASHEET");
    expect(ROLE_MESSAGING.ECONOMIC_BUYER.proof[0]).toBe("CASE_STUDY");
  });
});

describe("memberBrief", () => {
  it("gives the role's messages, tied to the deal's products, and the role's ask", () => {
    const b = memberBrief(base);
    expect(b.focus).toBe(ROLE_MESSAGING.ECONOMIC_BUYER.focus);
    expect(b.points.slice(0, 3)).toEqual([...ROLE_MESSAGING.ECONOMIC_BUYER.messages]);
    expect(b.points).toContain("Tie it to what Kafue Foods is buying: Colocation.");
    expect(b.nextStep).toBe(ROLE_MESSAGING.ECONOMIC_BUYER.ask);
  });

  it("leads with their doubts when the person is sceptical", () => {
    const b = memberBrief({ ...base, stance: "SKEPTIC" });
    expect(b.points[0]).toMatch(/^Ruth is sceptical/);
  });

  it("asks for a first meeting before anything else when they are not engaged", () => {
    const b = memberBrief({ ...base, engaged: false });
    expect(b.nextStep).toBe(
      "Ruth is not engaged yet, so start with a first conversation. Then aim for: a short meeting to agree the business case and the sign-off date.",
    );
  });

  it("asks a champion to introduce the key roles still missing", () => {
    const b = memberBrief({
      ...base,
      role: "CHAMPION",
      missingRoles: ["Economic buyer", "Technical buyer"],
    });
    expect(b.nextStep).toBe(
      "An introduction to the people still missing: Economic buyer, Technical buyer.",
    );
  });

  it("skips the product line when the deal has no products", () => {
    const b = memberBrief({ ...base, productNames: [] });
    expect(b.points).toHaveLength(3);
  });
});

describe("the message", () => {
  it("falls back to a plain message in the role's terms, with the material named", () => {
    const text = briefFallbackMessage(base, "Lusaka bank case study", "Mwila Banda");
    expect(text).toMatch(/sign-off date\?\n\nKind regards,\nMwila Banda$/);
    expect(briefFallbackMessage({ ...base, engaged: false }, null)).toMatch(
      /I am getting in touch about Kafue Foods racks/,
    );
    expect(text).toMatch(
      /^Hello Ruth,\n\nThank you for your time on Kafue Foods racks for Colocation\./,
    );
    expect(text).toContain("business case");
    expect(text).toContain('"Lusaka bank case study"');
    expect(text).not.toContain(String.fromCharCode(0x2014));
  });

  it("gives Brutus only the brief's facts, and a reply that sticks to them passes", () => {
    const b = memberBrief(base);
    const facts = briefFacts(base, b, null);
    expect(facts[0]).toBe("Recipient: Ruth, at Kafue Foods");
    expect(briefPrompt(facts, "Mwila")).toContain("The sender is Mwila.");
    const ok = checkFacts("Hello Ruth, could we agree the business case for Kafue Foods racks?", {
      texts: facts,
      numbers: [],
      ownProducts: [],
      catalogue: [],
      limits: { maxChars: 900, maxSentences: 7 },
    });
    expect(ok.ok).toBe(true);
  });
});
