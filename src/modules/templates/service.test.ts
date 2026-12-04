import { describe, expect, it } from "vitest";

import {
  MERGE_FIELDS,
  STARTER_TEMPLATES,
  mergeTemplate,
  placeholdersIn,
  smsSize,
  smsSizeLabel,
  templatesFor,
  unfilledFieldsError,
  unknownPlaceholders,
} from "./service";
import { templateInputSchema } from "./types";

// E14-04: the merge function and the rules around it.
const FULL = {
  contactFirstName: "Ruth",
  company: "Kafue Foods",
  ownerName: "Mutale Bwalya",
  product: "Dedicated Fibre",
  dealAmount: 12_000_000,
  meetingLink: "https://meet.example/mutale",
};

describe("the merge fields table", () => {
  it("holds the six fields the ticket names, then the campaign fields", () => {
    expect(MERGE_FIELDS.map((f) => f.key)).toEqual([
      "contact_first_name",
      "company",
      "owner_name",
      "product",
      "deal_amount",
      "meeting_link",
      "sender_name",
      "deal_name",
      "renewal_date",
    ]);
  });
});

describe("mergeTemplate", () => {
  it("fills every field, with the amount through formatZMW", () => {
    const out = mergeTemplate(
      "Hi {{contact_first_name}} at {{company}}, {{owner_name}} here: {{product}} for {{deal_amount}}. Book: {{meeting_link}}",
      FULL,
    );
    expect(out.missing).toEqual([]);
    expect(out.text).toContain("Hi Ruth at Kafue Foods, Mutale Bwalya here: Dedicated Fibre for ");
    expect(out.text).toMatch(/120,000/);
    expect(out.text).toContain("Book: https://meet.example/mutale");
    expect(out.text).not.toContain("{{");
  });

  it("keeps a field with no value as its placeholder and names it, never an empty gap", () => {
    const out = mergeTemplate(
      "Hi {{contact_first_name}}, your {{product}} quote is {{deal_amount}}.",
      {
        contactFirstName: "Ruth",
        product: "  ",
        dealAmount: null,
      },
    );
    expect(out.text).toBe("Hi Ruth, your {{product}} quote is {{deal_amount}}.");
    expect(out.missing).toEqual(["product", "deal_amount"]);
  });

  it("lists a missing field once, in the table's order, however it is written", () => {
    const out = mergeTemplate("{{ Meeting_Link }} {{company}} {{meeting_link}}", {});
    expect(out.missing).toEqual(["company", "meeting_link"]);
    expect(out.text).toBe("{{meeting_link}} {{company}} {{meeting_link}}");
  });

  it("treats a zero amount as a value and leaves text without fields alone", () => {
    expect(mergeTemplate("{{deal_amount}}", { dealAmount: 0 }).missing).toEqual([]);
    expect(mergeTemplate("No fields here.", {})).toEqual({ text: "No fields here.", missing: [] });
  });

  it("leaves a placeholder it does not know as it is", () => {
    const out = mergeTemplate("Hi {{nickname}}", FULL);
    expect(out).toEqual({ text: "Hi {{nickname}}", missing: [] });
  });
});

describe("what blocks a send", () => {
  it("lets a finished message through", () => {
    expect(unfilledFieldsError("Hi Ruth, see you at 10.")).toBeNull();
  });

  it("names every field still in the text", () => {
    expect(unfilledFieldsError("Hi {{contact_first_name}}")).toBe(
      "Fill in Contact first name before sending.",
    );
    expect(unfilledFieldsError("{{product}} at {{deal_amount}}, {{meeting_link}}")).toBe(
      "Fill in Product, Deal amount and Meeting link before sending.",
    );
  });

  it("blocks an unknown placeholder too, so no raw braces reach a customer", () => {
    expect(unfilledFieldsError("Hi {{nickname}}")).toBe("Fill in {{nickname}} before sending.");
  });
});

describe("placeholders", () => {
  it("finds each once and spots the ones outside the table", () => {
    expect(placeholdersIn("{{company}} {{ company }} {{x}}")).toEqual(["company", "x"]);
    expect(unknownPlaceholders("{{company}} {{first_name}}")).toEqual(["first_name"]);
    expect(unknownPlaceholders("plain")).toEqual([]);
  });
});

describe("smsSize", () => {
  it("counts GSM parts: 160 in one, then 153 a part", () => {
    expect(smsSize("")).toMatchObject({ segments: 0 });
    expect(smsSize("a".repeat(160))).toEqual({ characters: 160, segments: 1, unicode: false });
    expect(smsSize("a".repeat(161)).segments).toBe(2);
    expect(smsSize("a".repeat(306)).segments).toBe(2);
    expect(smsSize("a".repeat(307)).segments).toBe(3);
  });

  it("counts the extended GSM characters twice", () => {
    expect(smsSize("{}")).toMatchObject({ characters: 4, unicode: false });
  });

  it("counts Unicode parts: 70 in one, then 67 a part", () => {
    expect(smsSize("Mwabuka 😀")).toMatchObject({ unicode: true, segments: 1 });
    expect(smsSize("ш".repeat(70)).segments).toBe(1);
    expect(smsSize("ш".repeat(71)).segments).toBe(2);
  });

  it("says it in words", () => {
    expect(smsSizeLabel("Hello")).toBe("5 characters, 1 SMS part");
    expect(smsSizeLabel("a".repeat(200))).toBe("200 characters, 2 SMS parts");
  });
});

describe("templatesFor", () => {
  const t = (name: string, channel: "SMS" | "EMAIL", stageKey: string | null, active = true) => ({
    name,
    channel,
    stageKey,
    active,
  });
  const all = [
    t("B any", "SMS", null),
    t("A any", "SMS", null),
    t("Negotiate nudge", "SMS", "NEGOTIATE"),
    t("Proposal nudge", "SMS", "PROPOSAL"),
    t("Off", "SMS", null, false),
    t("Mail", "EMAIL", null),
  ];

  it("offers the channel's active templates for any stage when the record has none", () => {
    expect(templatesFor(all, { channel: "SMS" }).map((x) => x.name)).toEqual(["A any", "B any"]);
  });

  it("puts the record's stage first and leaves other stages out", () => {
    expect(templatesFor(all, { channel: "SMS", stageKey: "NEGOTIATE" }).map((x) => x.name)).toEqual(
      ["Negotiate nudge", "A any", "B any"],
    );
  });

  it("keeps channels apart", () => {
    expect(
      templatesFor(all, { channel: "EMAIL", stageKey: "NEGOTIATE" }).map((x) => x.name),
    ).toEqual(["Mail"]);
  });
});

describe("the starter templates", () => {
  it("are three a channel, each valid by the form's own rules, with unique names", () => {
    for (const channel of ["SMS", "EMAIL", "WHATSAPP"] as const) {
      expect(STARTER_TEMPLATES.filter((s) => s.channel === channel)).toHaveLength(3);
    }
    expect(new Set(STARTER_TEMPLATES.map((s) => s.name)).size).toBe(STARTER_TEMPLATES.length);
    for (const s of STARTER_TEMPLATES) {
      const parsed = templateInputSchema.safeParse({
        ...s,
        subject: s.subject ?? "",
        stageKey: "",
      });
      expect(parsed.success, s.name).toBe(true);
    }
  });
});

describe("the template form", () => {
  const ok = { name: "Hello", channel: "SMS", subject: "", body: "Hi {{company}}", stageKey: "" };
  const errorsOf = (input: Record<string, string>) => {
    const r = templateInputSchema.safeParse(input);
    return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message]));
  };

  it("accepts an SMS with no subject and no stage", () => {
    expect(templateInputSchema.parse(ok)).toMatchObject({ subject: null, stageKey: null });
  });

  it("needs a name, a known channel and a message", () => {
    expect(errorsOf({ ...ok, name: " " }).name).toBe("Give the template a name.");
    expect(errorsOf({ ...ok, channel: "FAX" }).channel).toBe("Pick SMS, Email or WhatsApp.");
    expect(errorsOf({ ...ok, body: "" }).body).toBe("Write the message.");
  });

  it("needs a subject for email and drops one given for another channel", () => {
    expect(errorsOf({ ...ok, channel: "EMAIL" }).subject).toBe("Give the email a subject.");
    expect(templateInputSchema.parse({ ...ok, subject: "Ignored" }).subject).toBeNull();
    expect(templateInputSchema.parse({ ...ok, channel: "EMAIL", subject: "Hi" }).subject).toBe(
      "Hi",
    );
  });

  it("refuses a field that is not in the table, in the body or the subject", () => {
    expect(errorsOf({ ...ok, body: "Hi {{first_name}}" }).body).toBe(
      "{{first_name}} is not a field. Use the fields listed below.",
    );
    expect(
      errorsOf({ ...ok, channel: "EMAIL", subject: "For {{boss}}", body: "Hello" }).subject,
    ).toContain("{{boss}}");
  });

  it("keeps an SMS within three parts and refuses an unknown stage", () => {
    expect(errorsOf({ ...ok, body: "a".repeat(481) }).body).toBe(
      "Keep an SMS under 480 characters.",
    );
    expect(errorsOf({ ...ok, stageKey: "maybe later" }).stageKey).toBe(
      "Pick a stage from the list.",
    );
    expect(templateInputSchema.parse({ ...ok, stageKey: "NEGOTIATE" }).stageKey).toBe("NEGOTIATE");
  });
});
