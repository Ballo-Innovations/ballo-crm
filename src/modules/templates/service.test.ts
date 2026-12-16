import { describe, expect, it } from "vitest";

import { resolveVocabulary } from "@/modules/industry/service";
import { DEFAULT_STYLE } from "@/modules/studio/service";

import {
  EMAIL_BLOCK_TYPES,
  MERGE_FIELDS,
  NO_FILTER,
  STARTER_TEMPLATES,
  blankDraft,
  copyDraft,
  copyName,
  designFromLegacy,
  designFromText,
  designText,
  draftErrors,
  draftInput,
  draftOf,
  fillText,
  filledParts,
  filterTemplates,
  inWords,
  isOn,
  mergeDesign,
  mergeFieldLabels,
  mergeTemplate,
  metaWordsChanged,
  missingFields,
  needsWhy,
  needsYou,
  newEmailBlock,
  placeholdersIn,
  playTitleIn,
  replyRate,
  sameDraft,
  smsSize,
  smsSizeLabel,
  sortTemplates,
  starterDesign,
  templateKey,
  templatesFor,
  testContext,
  testEmailFor,
  textParts,
  unfilledFieldsError,
  unknownPlaceholders,
  usageOf,
  variantTemplateIds,
  withoutChannel,
  type EmailDesign,
} from "./service";
import { emailBlockSchema, templateInputSchema } from "./types";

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
    // Names are unique per channel, and the channel is no longer typed into them.
    const keys = STARTER_TEMPLATES.map((s) => templateKey(s.channel, s.name));
    expect(new Set(keys).size).toBe(STARTER_TEMPLATES.length);
    for (const s of STARTER_TEMPLATES) expect(withoutChannel(s.name)).toBe(s.name);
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

// Templates page review (16 Dec 2026, option A "Tidy list"): names unique per channel, fields
// in the organisation's words, filters, order, "Used in" and email designs.
const B2B = resolveVocabulary("b2b");
const SCHOOL = resolveVocabulary("school");

describe("names without the channel typed in", () => {
  it("drops a leading channel or a trailing one in brackets, and starts with a capital", () => {
    expect(withoutChannel("SMS: first hello")).toBe("First hello");
    expect(withoutChannel("WhatsApp:quote sent")).toBe("Quote sent");
    expect(withoutChannel("email: book a meeting")).toBe("Book a meeting");
    expect(withoutChannel("Upcoming renewals (Email)")).toBe("Upcoming renewals");
    expect(withoutChannel("Fees reminder")).toBe("Fees reminder");
    // A name that is only a channel stays as it is, rather than becoming blank.
    expect(withoutChannel("SMS:")).toBe("SMS:");
  });

  it("matches an old prefixed name with the same message on the same channel only", () => {
    expect(templateKey("SMS", "SMS: first hello")).toBe(templateKey("SMS", "First hello"));
    expect(templateKey("SMS", "First hello")).not.toBe(templateKey("WHATSAPP", "First hello"));
  });

  it("names a copy that is free on its channel and within 80 characters", () => {
    expect(copyName("First hello", ["First hello"])).toBe("First hello (copy)");
    expect(copyName("First hello", ["First hello", "first hello (COPY)"])).toBe(
      "First hello (copy 2)",
    );
    expect(copyName("First hello (copy)", ["First hello (copy)"])).toBe("First hello (copy 2)");
    const long = "a".repeat(80);
    expect(copyName(long, [long])).toHaveLength(80);
    expect(copyName(long, [long]).endsWith(" (copy)")).toBe(true);
  });
});

describe("fields in the organisation's words", () => {
  it("names them for a business and for a school", () => {
    expect(mergeFieldLabels(B2B)).toMatchObject({
      contact_first_name: "First name",
      company: "Company",
      product: "Product",
      deal_amount: "Opportunity amount",
      sender_name: "Your name",
    });
    expect(mergeFieldLabels(SCHOOL)).toMatchObject({
      company: "Family",
      product: "Programme",
      deal_amount: "Admission amount",
      deal_name: "Admission name",
    });
  });

  it("splits a message into words and fields, leaving an unknown code as text", () => {
    expect(textParts("Hi {{contact_first_name}}, {{boss}} and {{ Company }}.")).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "field", key: "contact_first_name" },
      { kind: "text", text: ", {{boss}} and " },
      { kind: "field", key: "company" },
      { kind: "text", text: "." },
    ]);
    expect(textParts("")).toEqual([]);
    expect(inWords("Hi {{contact_first_name}} at {{company}}", mergeFieldLabels(SCHOOL))).toBe(
      "Hi First name at Family",
    );
  });

  it("fills a message for one record and names what the record lacks", () => {
    const ctx = { contactFirstName: "Ireen", company: "Mfuwe Microfinance" };
    expect(filledParts("Hi {{contact_first_name}}, {{product}}", ctx)).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "value", key: "contact_first_name", text: "Ireen" },
      { kind: "text", text: ", " },
      { kind: "missing", key: "product" },
    ]);
    expect(
      missingFields(["{{deal_amount}} for {{company}}", null, "{{product}} {{deal_amount}}"], ctx),
    ).toEqual(["product", "deal_amount"]);
    expect(fillText("Hi {{contact_first_name}}", ctx)).toBe("Hi Ireen");
  });
});

describe("campaign plays in the organisation's words", () => {
  it("keeps the business words and uses a school's own", () => {
    expect(playTitleIn("Push deals closing this month", B2B)).toBe("Push deals closing this month");
    expect(playTitleIn("Introduce yourself to new leads", SCHOOL)).toBe(
      "Introduce yourself to new enquiries",
    );
    expect(playTitleIn("Win back lost customers", SCHOOL)).toBe("Win back lost families");
    expect(playTitleIn("Offer the next best product", SCHOOL)).toBe(
      "Offer the next best programme",
    );
  });
});

type Row = Parameters<typeof isOn>[0] & {
  name: string;
  channel: "SMS" | "EMAIL" | "WHATSAPP";
  subject: string | null;
  body: string;
  stageKey: string | null;
  purpose: string | null;
  waStatus: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
  updatedAt: string;
  stats?: { sent: number; replied: number };
};
const row = (over: Partial<Row>): Row => ({
  name: "First hello",
  channel: "SMS",
  subject: null,
  body: "Hi {{contact_first_name}}",
  stageKey: null,
  purpose: null,
  active: true,
  approval: "APPROVED",
  waStatus: "NOT_SUBMITTED",
  updatedAt: "2026-11-18T08:00:00.000Z",
  ...over,
});
const MANAGER = { canManage: true, canApprove: true };
const MARKETING = { canManage: true, canApprove: false };
const REP = { canManage: false, canApprove: false };

describe("what needs you", () => {
  it("is a template waiting for approval, for those who approve", () => {
    const waiting = row({ approval: "PENDING" });
    expect(needsYou(waiting, MANAGER)).toBe(true);
    expect(needsYou(waiting, MARKETING)).toBe(false);
    expect(needsWhy(waiting)).toBe("waiting for your approval");
  });

  it("is a WhatsApp template in use that Meta has not approved, for those who write them", () => {
    const rejected = row({ channel: "WHATSAPP", waStatus: "REJECTED" });
    const notSent = row({ channel: "WHATSAPP", waStatus: "NOT_SUBMITTED" });
    expect(needsYou(rejected, MARKETING)).toBe(true);
    expect(needsYou(notSent, MANAGER)).toBe(true);
    expect(needsYou(notSent, REP)).toBe(false);
    expect(needsYou({ ...notSent, active: false }, MANAGER)).toBe(false);
    expect(needsYou(row({ channel: "WHATSAPP", waStatus: "PENDING" }), MANAGER)).toBe(false);
    expect(needsYou(row({}), MANAGER)).toBe(false);
    expect(needsWhy(rejected)).toBe("rejected by Meta");
    expect(needsWhy(notSent)).toBe("not sent to Meta");
  });

  it("counts a template as on only when it is switched on and approved", () => {
    expect(isOn(row({}))).toBe(true);
    expect(isOn(row({ active: false }))).toBe(false);
    expect(isOn(row({ approval: "PENDING" }))).toBe(false);
  });

  it("gives the reply rate only once something was sent", () => {
    expect(replyRate(undefined)).toBeNull();
    expect(replyRate({ sent: 0, replied: 0 })).toBeNull();
    expect(replyRate({ sent: 214, replied: 66 })).toBe(31);
  });
});

describe("the list's filters and order", () => {
  const labels = mergeFieldLabels(B2B);
  const rows = [
    row({ name: "Follow up", stageKey: "QUALIFY", purpose: "lead_follow_up" }),
    row({ name: "Last check-in", active: false, stats: { sent: 96, replied: 7 } }),
    row({
      name: "Introduction",
      channel: "EMAIL",
      subject: "A quick introduction for {{company}}",
      body: "Hello",
      purpose: "new_leads",
      stats: { sent: 120, replied: 29 },
      updatedAt: "2026-12-02T08:00:00.000Z",
    }),
    row({ name: "Planning 2027", channel: "EMAIL", approval: "PENDING" }),
    row({ name: "First hello", channel: "WHATSAPP", waStatus: "REJECTED" }),
    row({
      name: "Quote sent",
      stats: { sent: 10, replied: 5 },
      updatedAt: "2026-12-15T08:00:00.000Z",
    }),
  ];
  const names = (list: Row[]) => list.map((r) => `${r.channel} ${r.name}`);

  it("lets everything through with no filter", () => {
    expect(filterTemplates(rows, NO_FILTER, labels, MANAGER)).toHaveLength(rows.length);
  });

  it("filters by channel, unless the channel tabs are being counted", () => {
    const email = { ...NO_FILTER, channel: "EMAIL" as const };
    expect(names(filterTemplates(rows, email, labels, MANAGER))).toEqual([
      "EMAIL Introduction",
      "EMAIL Planning 2027",
    ]);
    expect(filterTemplates(rows, email, labels, MANAGER, true)).toHaveLength(rows.length);
  });

  it("filters by stage: one stage, or the ones offered at any stage", () => {
    expect(
      names(filterTemplates(rows, { ...NO_FILTER, stage: "QUALIFY" }, labels, MANAGER)),
    ).toEqual(["SMS Follow up"]);
    expect(filterTemplates(rows, { ...NO_FILTER, stage: "ANY" }, labels, MANAGER)).toHaveLength(5);
  });

  it("filters by campaign: one play, or the everyday ones", () => {
    expect(
      names(filterTemplates(rows, { ...NO_FILTER, purpose: "new_leads" }, labels, MANAGER)),
    ).toEqual(["EMAIL Introduction"]);
    expect(filterTemplates(rows, { ...NO_FILTER, purpose: "NONE" }, labels, MANAGER)).toHaveLength(
      4,
    );
  });

  it("filters by status: on, off, or what needs you", () => {
    const by = (status: "ON" | "OFF" | "NEEDS", viewer = MANAGER) =>
      names(filterTemplates(rows, { ...NO_FILTER, status }, labels, viewer));
    expect(by("OFF")).toEqual(["SMS Last check-in"]);
    expect(by("ON")).not.toContain("EMAIL Planning 2027");
    expect(by("NEEDS")).toEqual(["EMAIL Planning 2027", "WHATSAPP First hello"]);
    expect(by("NEEDS", MARKETING)).toEqual(["WHATSAPP First hello"]);
  });

  it("searches names, subjects and words, reading fields by their names", () => {
    const q = (text: string) =>
      names(filterTemplates(rows, { ...NO_FILTER, q: text }, labels, MANAGER));
    expect(q("  QUOTE ")).toEqual(["SMS Quote sent"]);
    expect(q("introduction for company")).toEqual(["EMAIL Introduction"]);
    expect(q("first name")).toHaveLength(5);
    expect(q("{{")).toEqual([]);
  });

  it("sorts by channel then name with switched-off ones last, by replies, or by newest change", () => {
    expect(names(sortTemplates(rows, "name"))).toEqual([
      "SMS Follow up",
      "SMS Quote sent",
      "SMS Last check-in",
      "EMAIL Introduction",
      "EMAIL Planning 2027",
      "WHATSAPP First hello",
    ]);
    expect(names(sortTemplates(rows, "replies")).slice(0, 3)).toEqual([
      "SMS Quote sent",
      "EMAIL Introduction",
      "SMS Last check-in",
    ]);
    expect(names(sortTemplates(rows, "recent")).slice(0, 2)).toEqual([
      "SMS Quote sent",
      "EMAIL Introduction",
    ]);
  });
});

describe("where a template is used", () => {
  const seq = { id: "s1", name: "New lead welcome" };
  const at = (iso: string) => new Date(iso);

  it("reads the template ids from a variants list, ignoring anything else", () => {
    expect(variantTemplateIds([{ key: "A", templateId: "t1" }, { key: "B" }, null, 3])).toEqual([
      "t1",
    ]);
    expect(variantTemplateIds(null)).toEqual([]);
  });

  it("lists sequence steps in order, then campaigns newest first, each once", () => {
    const uses = usageOf(
      [
        { order: 2, templateId: "t1", variants: null, sequence: seq },
        { order: 0, templateId: "t1", variants: [{ key: "A", templateId: "t2" }], sequence: seq },
      ],
      [
        {
          id: "c1",
          name: "November intro",
          templateId: "t1",
          variants: null,
          sentAt: at("2026-11-04T08:00:00Z"),
          createdAt: at("2026-11-01T08:00:00Z"),
        },
        {
          id: "c2",
          name: "Renewals",
          templateId: null,
          variants: [{ key: "A", templateId: "t1" }],
          sentAt: null,
          createdAt: at("2026-12-01T08:00:00Z"),
        },
      ],
    );
    expect(uses.get("t1")).toEqual([
      { kind: "SEQUENCE", id: "s1", name: "New lead welcome", step: 1 },
      { kind: "CAMPAIGN", id: "c2", name: "Renewals", at: "2026-12-01T08:00:00.000Z" },
      { kind: "CAMPAIGN", id: "c1", name: "November intro", at: "2026-11-04T08:00:00.000Z" },
    ]);
    expect(uses.get("t2")).toEqual([
      { kind: "SEQUENCE", id: "s1", name: "New lead welcome", step: 1 },
    ]);
    expect(uses.get("t3")).toBeUndefined();
  });
});

describe("email designs", () => {
  const design: EmailDesign = {
    style: DEFAULT_STYLE,
    blocks: [
      { id: "a", type: "heading", text: "Hello {{contact_first_name}}" },
      { id: "b", type: "text", text: "Your {{product}} renewal" },
      { id: "c", type: "button", text: "Book a time", href: "{{meeting_link}}" },
      { id: "d", type: "columns", left: "Left", right: "" },
      { id: "e", type: "divider" },
      { id: "f", type: "image", src: "https://www.example.test/a.png", text: "Shop" },
    ],
  };

  it("makes a plain-text body from the blocks that have words", () => {
    expect(designText(design)).toBe(
      "Hello {{contact_first_name}}\n\nYour {{product}} renewal\n\nBook a time: {{meeting_link}}\n\nLeft",
    );
  });

  it("fills every text in a design for one record and leaves the rest", () => {
    const merged = mergeDesign(design, {
      contactFirstName: "Ruth",
      meetingLink: "https://www.example.test/book",
    });
    expect(merged.blocks[0]!.text).toBe("Hello Ruth");
    expect(merged.blocks[1]!.text).toBe("Your {{product}} renewal");
    expect(merged.blocks[2]!.href).toBe("https://www.example.test/book");
    expect(merged.blocks[4]).toEqual({ id: "e", type: "divider" });
  });

  it("brings the first designer's blocks over", () => {
    const old = designFromLegacy([
      { type: "heading", text: "Hi" },
      { type: "signature", text: "Kind regards" },
      { type: "button", text: "Book", url: "https://www.example.test" },
      { type: "image", url: "https://www.example.test/a.png" },
      { type: "divider" },
      { type: "video" },
    ]);
    expect(old.blocks.map((b) => b.type)).toEqual([
      "heading",
      "text",
      "button",
      "image",
      "divider",
    ]);
    expect(old.blocks[2]).toMatchObject({ href: "https://www.example.test" });
    expect(old.style).toEqual(DEFAULT_STYLE);
  });

  it("turns a plain email into blocks, a paragraph each, and starts a new one with a greeting", () => {
    expect(designFromText("One\n\nTwo\nlines").blocks.map((b) => b.text)).toEqual([
      "One",
      "Two\nlines",
    ]);
    expect(designFromText("  ").blocks).toHaveLength(1);
    const fresh = starterDesign();
    expect(fresh.blocks[0]!.text).toBe("Hello {{contact_first_name}}");
    expect(unknownPlaceholders(designText(fresh))).toEqual([]);
  });
});

describe("a test email to yourself", () => {
  it("fills it in with your name and example values, marked as a test", () => {
    const ctx = testContext("Natasha Mwanza");
    expect(ctx).toMatchObject({ contactFirstName: "Natasha", senderName: "Natasha Mwanza" });
    expect(testContext("").contactFirstName).toBe("there");
    const plain = testEmailFor(
      { name: "Intro", subject: null, body: "Hi {{contact_first_name}}", design: null },
      ctx,
    );
    expect(plain).toEqual({ subject: "[Test] Intro", text: "Hi Natasha" });
  });

  it("sends a designed email as HTML too, filled in and escaped", () => {
    const mail = testEmailFor(
      {
        name: "Intro",
        subject: "For {{company}}",
        body: "Hello",
        design: {
          style: DEFAULT_STYLE,
          blocks: [
            { id: "a", type: "text", text: "<b>Hi</b> {{contact_first_name}}" },
            { id: "b", type: "button", text: "Book", href: "{{meeting_link}}" },
          ],
        },
      },
      testContext("Natasha Mwanza"),
    );
    expect(mail.subject).toBe("[Test] For Your company");
    expect(mail.html).toContain("&lt;b&gt;Hi&lt;/b&gt; Natasha");
    expect(mail.html).toContain('href="https://example.com/book"');
  });
});

describe("the editor's draft", () => {
  const saved = {
    id: "t1",
    name: "First hello",
    channel: "WHATSAPP" as const,
    subject: null,
    body: "Hello {{contact_first_name}}, how can we help?",
    stageKey: "QUALIFY",
    purpose: "new_leads",
    language: "en",
    design: null,
    waName: "first_hello",
    waCategory: "MARKETING",
    waHeader: "Welcome",
    waFooter: null,
    waButtons: [
      { type: "QUICK_REPLY" as const, text: "Call me" },
      { type: "URL" as const, text: "Book", url: "https://example.com/book" },
    ],
  };

  it("starts a new template empty on the channel picked, with a stage when given", () => {
    expect(blankDraft("SMS", { stageKey: "PROPOSE" })).toEqual({
      id: null,
      name: "",
      channel: "SMS",
      subject: "",
      body: "",
      stageKey: "PROPOSE",
      purpose: null,
      language: "en",
      design: null,
      waName: null,
      waCategory: "",
      waHeader: "",
      waFooter: "",
      waButtons: [],
    });
  });

  it("sends a saved template back unchanged, keeping Meta's name", () => {
    expect(draftInput(draftOf(saved))).toEqual({
      name: "First hello",
      channel: "WHATSAPP",
      subject: "",
      body: "Hello {{contact_first_name}}, how can we help?",
      stageKey: "QUALIFY",
      purpose: "new_leads",
      language: "en",
      design: "",
      waName: "first_hello",
      waCategory: "MARKETING",
      waHeader: "Welcome",
      waFooter: "",
      waButtons: JSON.stringify([
        { type: "QUICK_REPLY", text: "Call me" },
        { type: "URL", text: "Book", url: "https://example.com/book" },
      ]),
    });
    expect(templateInputSchema.safeParse(draftInput(draftOf(saved))).success).toBe(true);
  });

  it("drops the parts another channel does not have", () => {
    const sms = { ...draftOf(saved), channel: "SMS" as const, subject: "Ignored" };
    const input = draftInput(sms);
    expect([
      input.subject,
      input.waName,
      input.waCategory,
      input.waHeader,
      input.waButtons,
    ]).toEqual(["", "", "", "", ""]);
  });

  it("sends a designed email's words as its body, and its blocks as JSON", () => {
    const design: EmailDesign = {
      style: { ...DEFAULT_STYLE },
      blocks: [{ id: "a", type: "text", text: "Hello {{contact_first_name}}" }],
    };
    const input = draftInput({ ...blankDraft("EMAIL"), name: "Hi", subject: "Hi", design });
    expect(input.body).toBe("Hello {{contact_first_name}}");
    expect(JSON.parse(input.design)).toEqual(design);
    expect(templateInputSchema.parse(input).design).toEqual(design);
  });

  it("names a copy so it is free on its channel, as a new template", () => {
    const copy = copyDraft(saved, ["First hello", "First hello (copy)"]);
    expect([copy.id, copy.name, copy.waName, copy.body]).toEqual([
      null,
      "First hello (copy 2)",
      null,
      saved.body,
    ]);
  });

  it("knows when nothing changed, ignoring spaces at the ends", () => {
    const a = draftOf(saved);
    expect(sameDraft(a, { ...a, name: " First hello " })).toBe(true);
    expect(sameDraft(a, { ...a, stageKey: null })).toBe(false);
  });

  it("says when saving sends a WhatsApp template back to Meta", () => {
    const d = draftOf(saved);
    const approved = { ...saved, waStatus: "APPROVED" as const };
    expect(metaWordsChanged(d, approved)).toBe(false);
    expect(metaWordsChanged({ ...d, stageKey: null }, approved)).toBe(false);
    expect(metaWordsChanged({ ...d, body: "Hello again" }, approved)).toBe(true);
    expect(metaWordsChanged({ ...d, waButtons: [] }, approved)).toBe(true);
    expect(
      metaWordsChanged({ ...d, body: "Hello again" }, { ...approved, waStatus: "NOT_SUBMITTED" }),
    ).toBe(false);
  });

  it("checks a draft in the words the server uses", () => {
    const others = [{ id: "t9", channel: "SMS" as const, name: "Follow up" }];
    expect(draftErrors(blankDraft("EMAIL"), others, "Email")).toEqual({
      name: "Give the template a name.",
      subject: "Give the email a subject.",
      body: "Write the message.",
    });
    expect(
      draftErrors(
        { ...blankDraft("SMS"), name: "follow up", body: "x".repeat(481) },
        others,
        "SMS",
      ),
    ).toEqual({
      name: "Another SMS template is called this.",
      body: "Keep an SMS under 480 characters.",
    });
    expect(
      draftErrors({ ...blankDraft("WHATSAPP"), name: "Follow up", body: "Hi" }, others, "WhatsApp"),
    ).toEqual({});
    expect(
      draftErrors(
        { ...draftOf(saved), waButtons: [{ type: "QUICK_REPLY", text: " ", url: "" }] },
        others,
        "WhatsApp",
      ),
    ).toEqual({ buttons: "Name every button, or remove the empty one." });
  });

  it("gives every new block content the design schema accepts, fields in braces", () => {
    for (const type of EMAIL_BLOCK_TYPES) {
      expect(emailBlockSchema.safeParse(newEmailBlock(type)).success).toBe(true);
    }
    expect(newEmailBlock("heading").text).toBe("Hello {{contact_first_name}}");
    expect(newEmailBlock("button").href).toBe("{{meeting_link}}");
  });
});
