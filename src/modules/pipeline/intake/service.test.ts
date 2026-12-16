import { describe, expect, it } from "vitest";

import {
  appendNote,
  buildLeadDraft,
  companyFromEmail,
  displayName,
  domainMatchesWebsite,
  emailDomain,
  findPhone,
  guessSector,
  intakeNote,
  isOpenLead,
  MESSAGE_MAX,
  nameFromEmail,
  NOTES_MAX,
  UNKNOWN_COMPANY,
} from "./service";

// E9-09 lead intake: every channel (website form, email, SMS, API) goes through one set of rules.
const AT = new Date("2026-12-01T08:30:00.000Z"); // 10:30 in Lusaka

describe("reading who sent it", () => {
  it("takes the company from a business email domain, not from free mail", () => {
    expect(companyFromEmail("ruth@kafuevalley.co.zm")).toBe("Kafuevalley");
    expect(companyFromEmail("ops@lusaka-grain-traders.com")).toBe("Lusaka Grain Traders");
    expect(companyFromEmail("it@mail.chongwe-council.gov.zm")).toBe("Chongwe Council");
    expect(companyFromEmail("someone@gmail.com")).toBeNull();
    expect(companyFromEmail("someone@yahoo.co.uk")).toBeNull();
    expect(companyFromEmail("not an email")).toBeNull();
  });

  it("takes a contact name from the address when nothing better is given", () => {
    expect(nameFromEmail("ruth.phiri@x.zm")).toBe("Ruth Phiri");
    expect(nameFromEmail("john_banda2@x.zm")).toBe("John Banda");
    expect(nameFromEmail("info@x.zm")).toBe("Info");
    expect(nameFromEmail("123@x.zm")).toBeNull();
  });

  it("reads the display name from a From header", () => {
    expect(displayName('"Ruth Phiri" <ruth@x.zm>')).toBe("Ruth Phiri");
    expect(displayName("Ruth Phiri <ruth@x.zm>")).toBe("Ruth Phiri");
    expect(displayName("ruth@x.zm")).toBeNull();
  });

  it("lower-cases the email domain", () => {
    expect(emailDomain("Ruth@Kafue.ZM")).toBe("kafue.zm");
    expect(emailDomain("nope")).toBeNull();
  });

  it("finds the first valid phone number in free text, as E.164", () => {
    expect(findPhone("Call me on 0977 123 456 after 2pm")).toBe("+260977123456");
    expect(findPhone("Tel: +260 96 555 1234. Thanks")).toBe("+260965551234");
    expect(findPhone("Order 12 of 2026, budget 500000")).toBeNull();
  });

  it("guesses the sector from keywords in the company and message", () => {
    expect(guessSector("Kafue Microfinance Bank")).toBe("BANKING");
    expect(guessSector("We run three copper mines near Solwezi")).toBe("MINING");
    expect(guessSector("Chongwe District Council wants fibre")).toBe("GOVERNMENT");
    expect(guessSector("St Mary's Hospital")).toBe("EDUCATION_HEALTH");
    expect(guessSector("Solar power installer")).toBe("ENERGY");
    expect(guessSector("A supermarket chain")).toBe("RETAIL");
    expect(guessSector("Hello there")).toBeNull();
  });

  it("guesses only from the organisation's own sectors, by keyword or by name (E12-15)", () => {
    const sectors = [
      { key: "AGRICULTURE", name: "Agriculture", archived: false },
      { key: "BANKING", name: "Financial services", archived: false },
      { key: "MINING", name: "Mining", archived: true },
    ];
    // A renamed standard sector keeps its keywords; an archived one is never guessed.
    expect(guessSector("Kafue Microfinance Bank", sectors)).toBe("BANKING");
    expect(guessSector("We run three copper mines", sectors)).toBeNull();
    expect(guessSector("A supermarket chain", sectors)).toBeNull();
    // Its own sectors are found by their name.
    expect(guessSector("Mkushi agriculture co-operative", sectors)).toBe("AGRICULTURE");
  });

  it("keeps a sector the sender named only if the organisation uses it", () => {
    const sectors = [{ key: "AGRICULTURE", name: "Agriculture", archived: false }];
    const draft = (sector: string) =>
      buildLeadDraft({ channel: "API", company: "X", email: "a@x.zm", sector }, AT, sectors);
    expect(draft("AGRICULTURE")).toMatchObject({ ok: true, draft: { sector: "AGRICULTURE" } });
    expect(draft("RETAIL")).toMatchObject({ ok: true, draft: { sector: null } });
  });
});

describe("buildLeadDraft", () => {
  it("builds a lead from a website form, keeping what the person typed", () => {
    const r = buildLeadDraft(
      {
        channel: "WEB_FORM",
        company: " Kafue Valley Foods ",
        contactName: "Ruth Phiri",
        email: "Ruth@KafueValley.co.zm",
        phone: "0977 123 456",
        message: "We need 100 Mbps fibre for our supermarket branches.",
      },
      AT,
    );
    expect(r).toEqual({
      ok: true,
      draft: {
        company: "Kafue Valley Foods",
        contactName: "Ruth Phiri",
        email: "ruth@kafuevalley.co.zm",
        phone: "+260977123456",
        sector: "RETAIL",
        notes:
          "Website form, 1 Dec 2026, 10:30: We need 100 Mbps fibre for our supermarket branches.",
      },
    });
  });

  it("keeps the form's own note (a call request, the grade) after the message", () => {
    const r = buildLeadDraft(
      {
        channel: "WEB_FORM",
        contactName: "Patrick Chirwa",
        phone: "96 555 0124",
        note: " Wants a call back by 11:40 on Tue 1 Dec.\nGrade: Form 1. ",
      },
      AT,
    );
    expect(r.ok && r.draft.notes).toBe(
      "Website form, 1 Dec 2026, 10:30\n\nWants a call back by 11:40 on Tue 1 Dec.\nGrade: Form 1.",
    );
  });

  it("fills company, name and phone from an email alone", () => {
    const r = buildLeadDraft(
      {
        channel: "EMAIL",
        from: "Ruth Phiri <ruth@lusaka-grain-traders.com>",
        message: "Quote for colocation please. Reach me on 0966 111 222.",
      },
      AT,
    );
    expect(r.ok && r.draft).toMatchObject({
      company: "Lusaka Grain Traders",
      contactName: "Ruth Phiri",
      email: "ruth@lusaka-grain-traders.com",
      phone: "+260966111222",
    });
  });

  it("keeps an SMS lead with only a phone, under a placeholder company", () => {
    const r = buildLeadDraft({ channel: "SMS", phone: "+260977000111", message: "Interested" }, AT);
    expect(r.ok && r.draft).toMatchObject({
      company: UNKNOWN_COMPANY,
      contactName: "+260 97 700 0111",
      email: null,
      phone: "+260977000111",
    });
  });

  it("uses the person's name as the company for free-mail senders", () => {
    const r = buildLeadDraft({ channel: "EMAIL", from: "Joe Mwale <joe@gmail.com>" }, AT);
    expect(r.ok && r.draft.company).toBe("Joe Mwale");
  });

  it("refuses a lead with no way to contact them", () => {
    expect(buildLeadDraft({ channel: "WEB_FORM", company: "A", contactName: "B" }, AT)).toEqual({
      ok: false,
      reason: "NO_CONTACT",
    });
  });

  it("drops a bad email or phone instead of storing it", () => {
    const r = buildLeadDraft(
      { channel: "API", company: "A", contactName: "B", email: "nope", phone: "+260977000111" },
      AT,
    );
    expect(r.ok && r.draft).toMatchObject({ email: null, phone: "+260977000111" });
  });

  it("keeps an explicit sector over the guess", () => {
    const r = buildLeadDraft(
      { channel: "API", company: "Copper Bank", email: "a@b.zm", sector: "MINING" },
      AT,
    );
    expect(r.ok && r.draft.sector).toBe("MINING");
  });
});

describe("notes", () => {
  it("labels each channel and stamps the time in Lusaka", () => {
    expect(intakeNote("EMAIL", "Hello", AT)).toBe("Email, 1 Dec 2026, 10:30: Hello");
    expect(intakeNote("SMS", "  ", AT)).toBe("SMS, 1 Dec 2026, 10:30");
    // Notes must stay editable in the lead form, which takes up to 2,000 characters.
    expect(intakeNote("API", "x".repeat(3000), AT)).toHaveLength(
      "API, 1 Dec 2026, 10:30: ".length + MESSAGE_MAX,
    );
    expect(NOTES_MAX).toBe(2000);
  });

  it("appends a new note under the old ones and keeps the newest within the limit", () => {
    expect(appendNote(null, "new")).toBe("new");
    expect(appendNote("old", "new")).toBe("old\n\nnew");
    const long = appendNote("a".repeat(NOTES_MAX), "new");
    expect(long).toHaveLength(NOTES_MAX);
    expect(long.endsWith("\n\nnew")).toBe(true);
  });
});

describe("matching", () => {
  it("matches an email domain to an account website", () => {
    expect(domainMatchesWebsite("kafue.zm", "https://www.kafue.zm/")).toBe(true);
    expect(domainMatchesWebsite("mail.kafue.zm", "kafue.zm")).toBe(true);
    expect(domainMatchesWebsite("kafue.zm", "www.notkafue.zm")).toBe(false);
    expect(domainMatchesWebsite("kafue.zm", null)).toBe(false);
  });

  it("treats only leads still being worked as open", () => {
    expect(isOpenLead("NEW")).toBe(true);
    expect(isOpenLead("CONTACTED")).toBe(true);
    expect(isOpenLead("QUALIFIED")).toBe(true);
    expect(isOpenLead("CONVERTED")).toBe(false);
    expect(isOpenLead("DISQUALIFIED")).toBe(false);
  });
});
