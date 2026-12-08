import { describe, expect, it } from "vitest";

import {
  MAX_IMPORT_BYTES,
  checkImportFile,
  importSummary,
  matchPerson,
  peopleFromCards,
  peopleFromCsv,
  peopleFromText,
  phoneKey,
  type MatchIndex,
} from "./service";

// Lead capture, Imports: the rules that turn a dropped file into people to check, and match each
// against what the CRM holds. Names and companies are fictional.

describe("checkImportFile", () => {
  it("knows a CSV, a PDF and the photo types by extension or type", () => {
    expect(checkImportFile({ name: "leads.csv", size: 10, type: "text/csv" })).toEqual({
      ok: true,
      kind: "CSV",
    });
    expect(checkImportFile({ name: "Shortlist.PDF", size: 10, type: "" })).toEqual({
      ok: true,
      kind: "PDF",
    });
    for (const name of ["cards.jpg", "cards.jpeg", "sheet.png", "sheet.webp"]) {
      expect(checkImportFile({ name, size: 10, type: "" })).toEqual({ ok: true, kind: "IMAGE" });
    }
    expect(checkImportFile({ name: "photo", size: 10, type: "image/png" })).toEqual({
      ok: true,
      kind: "IMAGE",
    });
  });

  it("refuses an empty file, one over 10 MB and other types, with a reason", () => {
    expect(checkImportFile({ name: "a.csv", size: 0, type: "" })).toMatchObject({ ok: false });
    expect(checkImportFile({ name: "a.csv", size: MAX_IMPORT_BYTES + 1, type: "" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("10 MB"),
    });
    expect(checkImportFile({ name: "notes.docx", size: 10, type: "" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("CSV"),
    });
  });
});

describe("peopleFromCsv", () => {
  it("maps common column names, whatever their case or order", () => {
    const people = peopleFromCsv([
      ["Email Address", "Full Name", "Organisation", "Mobile", "Job Title"],
      [
        "gmwansa@cwt.org.zm",
        "Grace Mwansa",
        "Chipata Water Trust",
        "+260 97 555 0192",
        "IT Officer",
      ],
    ]);
    expect(people).toEqual([
      {
        key: "p1",
        name: "Grace Mwansa",
        role: "IT Officer",
        company: "Chipata Water Trust",
        email: "gmwansa@cwt.org.zm",
        phone: "+260 97 555 0192",
      },
    ]);
  });

  it("joins first and last name columns, and skips rows with nothing in them", () => {
    const people = peopleFromCsv([
      ["First name", "Last name", "Company", "Phone"],
      ["Lombe", "Chanda", "Zambezi Pharmacies", "0977 000 111"],
      ["", "", "", ""],
    ]);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ name: "Lombe Chanda", company: "Zambezi Pharmacies" });
  });

  it("reads nobody from a header alone or from columns it does not know", () => {
    expect(peopleFromCsv([["Name", "Email"]])).toEqual([]);
    expect(
      peopleFromCsv([
        ["Colour", "Size"],
        ["Red", "XL"],
      ]),
    ).toEqual([]);
  });

  it("drops a bad email and a lowercased address is kept", () => {
    const [p] = peopleFromCsv([
      ["Name", "Email", "Company"],
      ["Mutale Kasonde", "MKasonde@Riverside.zm", "Riverside General Hospital"],
      ["Bwalya Tembo", "not-an-email", "Kafue Cement"],
    ]);
    expect(p!.email).toBe("mkasonde@riverside.zm");
    const second = peopleFromCsv([
      ["Name", "Email", "Company"],
      ["Bwalya Tembo", "not-an-email", "Kafue Cement"],
    ])[0];
    expect(second!.email).toBeNull();
  });
});

describe("peopleFromCards", () => {
  it("turns Brutus's contacts into people, numbered in order", () => {
    expect(
      peopleFromCards([
        {
          firstName: "Lombe",
          lastName: "Chanda",
          email: "lchanda@zambezipharm.zm",
          phone: "+260 97 555 0192",
          company: "Zambezi Pharmacies Ltd",
          jobTitle: "Head of Infrastructure",
        },
        { firstName: "Mutale", lastName: "Kasonde", company: "Riverside" },
        {},
      ]),
    ).toEqual([
      {
        key: "p1",
        name: "Lombe Chanda",
        role: "Head of Infrastructure",
        company: "Zambezi Pharmacies Ltd",
        email: "lchanda@zambezipharm.zm",
        phone: "+260 97 555 0192",
      },
      {
        key: "p2",
        name: "Mutale Kasonde",
        role: null,
        company: "Riverside",
        email: null,
        phone: null,
      },
    ]);
  });
});

describe("peopleFromText", () => {
  it("reads a sign-in sheet laid out one person per line", () => {
    const text = [
      "Infracom Expo 2026 - visitors",
      "Grace Mwansa IT Officer Chipata Water Trust gmwansa@cwt.org.zm +260 97 555 0192",
      "Bwalya Tembo Procurement Kafue Cement Ltd btembo@kafuecement.zm",
    ].join("\n");
    expect(peopleFromText(text)).toEqual([
      {
        key: "p1",
        name: "Grace Mwansa",
        role: "IT Officer",
        company: "Chipata Water Trust",
        email: "gmwansa@cwt.org.zm",
        phone: "+260 97 555 0192",
      },
      {
        key: "p2",
        name: "Bwalya Tembo",
        role: "Procurement",
        company: "Kafue Cement Ltd",
        email: "btembo@kafuecement.zm",
        phone: null,
      },
    ]);
  });

  it("reads a contact block whose email and phone sit on their own lines", () => {
    const text = [
      "Shortlisted suppliers",
      "",
      "Mutale Kasonde",
      "Chief Technology Officer",
      "Riverside General Hospital",
      "mkasonde@riverside.zm",
      "+260 96 300 4471",
      "",
      "Natasha Phiri",
      "Copperhill Logistics",
      "nphiri@copperhill.co.zm",
    ].join("\n");
    expect(peopleFromText(text)).toEqual([
      {
        key: "p1",
        name: "Mutale Kasonde",
        role: "Chief Technology Officer",
        company: "Riverside General Hospital",
        email: "mkasonde@riverside.zm",
        phone: "+260 96 300 4471",
      },
      {
        key: "p2",
        name: "Natasha Phiri",
        role: null,
        company: "Copperhill Logistics",
        email: "nphiri@copperhill.co.zm",
        phone: null,
      },
    ]);
  });

  it("finds nobody in text with no email or phone", () => {
    expect(peopleFromText("Annual report 2026\nRevenue grew in every province.")).toEqual([]);
  });
});

describe("matchPerson", () => {
  const index: MatchIndex = {
    accounts: [{ name: "Zambezi Pharmacies" }],
    contacts: [
      { email: "lchanda@zambezipharm.zm", phone: null, accountName: "Zambezi Pharmacies" },
    ],
    leads: [{ email: "nphiri@copperhill.co.zm", phone: null, company: "Copperhill Logistics" }],
  };
  const person = (p: Partial<Parameters<typeof matchPerson>[0]>) => ({
    key: "p1",
    name: "Someone",
    role: null,
    company: null,
    email: null,
    phone: null,
    ...p,
  });

  it("a known contact's email is on that account", () => {
    expect(matchPerson(person({ email: "LChanda@zambezipharm.zm" }), index)).toEqual({
      match: "EXISTING_ACCOUNT",
      accountName: "Zambezi Pharmacies",
    });
  });

  it("a company named like an account is on that account, whatever its suffix", () => {
    expect(
      matchPerson(person({ company: "Zambezi Pharmacies Ltd", phone: "0977 111 222" }), index),
    ).toEqual({ match: "EXISTING_ACCOUNT", accountName: "Zambezi Pharmacies" });
  });

  it("an open lead's email, phone or company is an existing lead", () => {
    expect(matchPerson(person({ email: "nphiri@copperhill.co.zm" }), index).match).toBe(
      "EXISTING_LEAD",
    );
    expect(
      matchPerson(person({ company: "Copperhill Logistics", email: "x@copperhill.co.zm" }), index)
        .match,
    ).toBe("EXISTING_LEAD");
  });

  it("someone with a way to reach them and nothing known is new", () => {
    expect(
      matchPerson(person({ company: "Chipata Water Trust", email: "g@cwt.org.zm" }), index),
    ).toEqual({ match: "NEW" });
  });

  it("no email and no phone, or no name and no company, is unclear", () => {
    expect(matchPerson(person({ company: "Kafue Cement" }), index).match).toBe("UNCLEAR");
    expect(matchPerson(person({ name: null, company: null, email: "a@b.zm" }), index).match).toBe(
      "UNCLEAR",
    );
  });
});

describe("phoneKey", () => {
  it("compares numbers by their last nine digits", () => {
    expect(phoneKey("+260 97 555 0192")).toBe(phoneKey("0975550192"));
    expect(phoneKey("12")).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });
});

describe("importSummary", () => {
  const base = {
    sentAt: null as Date | null,
    peopleCount: 4,
    suggested: 0,
    merged: 0,
    duplicate: 0,
    existing: 0,
    skipped: 0,
  };
  it("a file not sent yet says how many were found", () => {
    expect(importSummary(base)).toBe("4 people found, not sent yet");
    expect(importSummary({ ...base, peopleCount: 1 })).toBe("1 person found, not sent yet");
  });

  it("a sent file lists what happened, leaving out the zeros", () => {
    expect(importSummary({ ...base, sentAt: new Date(), suggested: 3 })).toBe(
      "3 sent to Suggested",
    );
    expect(
      importSummary({
        ...base,
        sentAt: new Date(),
        suggested: 2,
        merged: 1,
        duplicate: 1,
        existing: 1,
        skipped: 2,
      }),
    ).toBe(
      "2 sent to Suggested, 1 added to an open lead, 1 already sent, 1 already a contact, 2 skipped",
    );
    expect(importSummary({ ...base, sentAt: new Date() })).toBe("Nobody was sent");
  });
});
