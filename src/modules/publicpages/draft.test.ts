import { describe, expect, it } from "vitest";

import {
  acceptFormDraftReply,
  buildFormDraftPrompt,
  slugFromTitle,
  templateFormDraft,
} from "./draft";
import { formDraftSchema, MAX_FIELDS, savePageSchema } from "./types";

// Draft a form with Brutus: the admin says what the form is for, Brutus proposes the questions,
// the admin reviews them in the editor before saving. Nothing here saves anything.

/** A draft passes the same rules a person's own form must pass when saved. */
const saves = (draft: unknown) =>
  savePageSchema.safeParse({
    kind: "FORM",
    slug: "a-form",
    ...(draft as object),
  }).success;

const reply = (o: unknown) => JSON.stringify(o);

describe("acceptFormDraftReply", () => {
  const good = {
    title: "Mining Indaba stand",
    intro: "Leave your details and we will send the rack pricing.",
    fields: [
      { key: "name", label: "Your name", type: "TEXT", required: true },
      { key: "email", label: "Work email", type: "EMAIL", required: true },
      { key: "company", label: "Company", type: "TEXT", required: false },
      { key: "racks", label: "How many racks do you need?", type: "TEXT", required: false },
    ],
    consentText: "Send me news about our data centre",
    thankYou: "Thanks, we will be in touch within a day.",
  };

  it("turns a good reply into a draft that saves as a form", () => {
    const r = acceptFormDraftReply(reply(good));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const draft = formDraftSchema.parse(JSON.parse(r.text));
    expect(draft.title).toBe("Mining Indaba stand");
    expect(draft.fields.map((f) => f.key)).toEqual(["name", "email", "company", "racks"]);
    expect(saves(draft)).toBe(true);
  });

  it("finds the JSON inside a code fence or words around it", () => {
    const r = acceptFormDraftReply("Here you go:\n```json\n" + reply(good) + "\n```");
    expect(r.ok).toBe(true);
  });

  it("tidies keys, drops repeats and unknown answer types", () => {
    const r = acceptFormDraftReply(
      reply({
        ...good,
        fields: [
          { key: "Name", label: "Your name", type: "TEXT", required: true },
          { key: "email", label: "Email", type: "EMAIL", required: true },
          { key: "email", label: "Email again", type: "EMAIL" },
          { key: "Budget (K)", label: "Budget", type: "NUMBER" },
          { key: "2nd site", label: "Second site?", type: "CHECKBOX" },
        ],
      }),
    );
    if (!r.ok) throw new Error(r.reason);
    const draft = formDraftSchema.parse(JSON.parse(r.text));
    expect(draft.fields.map((f) => [f.key, f.type])).toEqual([
      ["name", "TEXT"],
      ["email", "EMAIL"],
      ["budget_k", "TEXT"],
      ["q_2nd_site", "CHECKBOX"],
    ]);
    expect(saves(draft)).toBe(true);
  });

  it("puts back the name question and a way to reply when Brutus leaves them out", () => {
    const r = acceptFormDraftReply(
      reply({ ...good, fields: [{ key: "racks", label: "Racks needed", type: "TEXT" }] }),
    );
    if (!r.ok) throw new Error(r.reason);
    const draft = formDraftSchema.parse(JSON.parse(r.text));
    expect(draft.fields[0]?.key).toBe("name");
    expect(draft.fields.some((f) => f.key === "email")).toBe(true);
    expect(saves(draft)).toBe(true);
  });

  it(`keeps at most ${MAX_FIELDS} questions, the name and email included`, () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      key: `q${i}`,
      label: `Question ${i}`,
      type: "TEXT",
    }));
    const r = acceptFormDraftReply(reply({ ...good, fields: many }));
    if (!r.ok) throw new Error(r.reason);
    const draft = formDraftSchema.parse(JSON.parse(r.text));
    expect(draft.fields).toHaveLength(MAX_FIELDS);
    expect(saves(draft)).toBe(true);
  });

  it("gives a thank-you text when Brutus leaves it out, and trims long text", () => {
    const r = acceptFormDraftReply(
      reply({ ...good, thankYou: "", title: "T".repeat(300), intro: "I".repeat(900) }),
    );
    if (!r.ok) throw new Error(r.reason);
    const draft = formDraftSchema.parse(JSON.parse(r.text));
    expect(draft.thankYou.length).toBeGreaterThan(0);
    expect(draft.title.length).toBeLessThanOrEqual(120);
    expect(draft.intro?.length).toBeLessThanOrEqual(600);
  });

  it("refuses a reply that is not a form", () => {
    expect(acceptFormDraftReply("Sorry, I can't help with that.").ok).toBe(false);
    expect(acceptFormDraftReply(reply({ title: "x" })).ok).toBe(false);
    expect(acceptFormDraftReply(reply({ title: "", fields: good.fields })).ok).toBe(false);
    expect(acceptFormDraftReply(reply({ ...good, fields: [] })).ok).toBe(false);
  });
});

describe("templateFormDraft (when Brutus is off, slow or on a plan without it)", () => {
  it("asks about the visit for an event stand", () => {
    const d = templateFormDraft("Our stand at the Mining Indaba expo");
    expect(d.fields.map((f) => f.key)).toContain("company");
    expect(d.fields.map((f) => f.key)).toContain("interest");
    expect(saves(d)).toBe(true);
  });

  it("asks for a time for a demo or a visit", () => {
    const d = templateFormDraft("Book a data centre tour");
    expect(d.fields.map((f) => f.key)).toContain("preferred_time");
    expect(saves(d)).toBe(true);
  });

  it("keeps a newsletter sign-up short, with consent", () => {
    const d = templateFormDraft("Newsletter sign-up for our mailing list");
    expect(d.fields.map((f) => f.key)).toEqual(["name", "email"]);
    expect(d.consentText).not.toBeNull();
    expect(saves(d)).toBe(true);
  });

  it("starts any other form from the standard questions, titled from the purpose", () => {
    const d = templateFormDraft("  website contact form  ");
    expect(d.title).toBe("Website contact form");
    expect(d.fields.map((f) => f.key)).toEqual(["name", "email", "phone", "message"]);
    expect(saves(d)).toBe(true);
  });
});

describe("buildFormDraftPrompt", () => {
  it("names the organisation, the purpose, the rules and the reply shape", () => {
    const p = buildFormDraftPrompt({
      purpose: "Stand at the expo",
      organisation: "Luangwa Networks",
    });
    expect(p).toContain("Luangwa Networks");
    expect(p).toContain("Stand at the expo");
    expect(p).toContain(`at most ${MAX_FIELDS}`);
    expect(p).toContain('"fields"');
  });
});

describe("slugFromTitle", () => {
  it("makes an address that the page rules accept", () => {
    expect(slugFromTitle("Mining Indaba: stand 2027!")).toBe("mining-indaba-stand-2027");
    expect(slugFromTitle("É")).toBe("form");
    expect(slugFromTitle("x".repeat(90)).length).toBeLessThanOrEqual(60);
  });
});
