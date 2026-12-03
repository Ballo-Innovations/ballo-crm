import { describe, expect, it } from "vitest";

import {
  blockedBy,
  confirmationChannel,
  dncKeysFor,
  domainSuffixes,
  guessDncKind,
  isStopMessage,
  mentionsPerson,
  normaliseDnc,
  normaliseDomain,
  optOutKeys,
  parseDncImport,
  personalProvenance,
  readRetention,
  retentionCutoffs,
  retentionDays,
  withoutPersonalEnrichment,
} from "./service";
import { RETENTION, STOP_PHRASES } from "./types";

// E13-46 acceptance criteria, pure rules: opt-out words in English, Bemba and Nyanja; the
// do-not-contact match on email, phone, domain and channel id; the import; the retention table
// with per-organisation periods within limits; what erase removes.

describe("isStopMessage", () => {
  it.each([
    "STOP",
    "stop",
    "Stop.",
    " UNSUBSCRIBE ",
    "Unsubscribe please",
    "STOP!!",
    "opt-out",
    "pls stop",
    "Stop, thank you",
  ])("treats %j as an opt-out", (text) => expect(isStopMessage(text)).toBe(true));

  it("knows every phrase of the table, in each language", () => {
    for (const lang of ["en", "bem", "nya"] as const) {
      expect(STOP_PHRASES[lang].length).toBeGreaterThan(0);
      for (const p of STOP_PHRASES[lang]) expect(isStopMessage(p.toUpperCase())).toBe(true);
    }
  });

  it("knows the Bemba and Nyanja forms", () => {
    expect(isStopMessage("Leka")).toBe(true);
    expect(isStopMessage("Lekeni ukuntumina")).toBe(true);
    expect(isStopMessage("Siyani")).toBe(true);
    expect(isStopMessage("Musanditumire chonde")).toBe(true);
  });

  it.each([
    "",
    null,
    undefined,
    "Stop by our office on Monday",
    "Please send the quote, then stop",
    "We want 20 Mbps fibre",
    "Don't stop the service",
    "stop ".repeat(30),
  ])("does not treat %j as an opt-out", (text) => expect(isStopMessage(text)).toBe(false));
});

describe("confirmationChannel", () => {
  it("sends on SMS, email and WhatsApp only", () => {
    expect(confirmationChannel("SMS")).toBe("sms");
    expect(confirmationChannel("EMAIL")).toBe("email");
    expect(confirmationChannel("WHATSAPP")).toBe("whatsapp");
    expect(confirmationChannel("FACEBOOK")).toBeNull();
    expect(confirmationChannel("WEB_FORM")).toBeNull();
  });
});

describe("normaliseDnc", () => {
  it("normalises each kind like LeadIdentity.value", () => {
    expect(normaliseDnc("EMAIL", " Ruth@Kafue.Example ")).toBe("ruth@kafue.example");
    expect(normaliseDnc("EMAIL", "mailto:ruth@kafue.example")).toBe("ruth@kafue.example");
    expect(normaliseDnc("EMAIL", "not an email")).toBeNull();
    expect(normaliseDnc("PHONE", "0977 123 456")).toBe("+260977123456");
    expect(normaliseDnc("PHONE", "call me")).toBeNull();
    expect(normaliseDnc("DOMAIN", "https://www.Kafue.example/about")).toBe("kafue.example");
    expect(normaliseDnc("DOMAIN", "@kafue.example")).toBe("kafue.example");
    expect(normaliseDnc("DOMAIN", "kafue")).toBeNull();
    expect(normaliseDnc("CHANNEL_ID", "@Grace_Z")).toBe("grace_z");
    expect(normaliseDnc("CHANNEL_ID", "two words")).toBeNull();
    expect(normaliseDnc("CHANNEL_ID", "  ")).toBeNull();
  });

  it("reads domains with ports, query strings and a trailing dot", () => {
    expect(normaliseDomain("http://kafue.example:8080/?a=1")).toBe("kafue.example");
    expect(normaliseDomain("kafue.example.")).toBe("kafue.example");
    expect(domainSuffixes("mail.kafue.example")).toEqual(["mail.kafue.example", "kafue.example"]);
  });
});

describe("dncKeysFor and blockedBy", () => {
  const person = {
    email: "Ruth@Mail.Kafue.example",
    phone: "0977123456",
    identities: [
      { kind: "WHATSAPP" as const, value: "+260966000111" },
      { kind: "MESSENGER" as const, value: "PSID-42" },
      { kind: "EMAIL" as const, value: "ruth.phiri@other.example" },
    ],
  };

  it("lists the emails, their domains, the phones and the channel ids", () => {
    const keys = dncKeysFor(person).map((k) => `${k.kind}:${k.value}`);
    expect(keys).toEqual(
      expect.arrayContaining([
        "EMAIL:ruth@mail.kafue.example",
        "DOMAIN:mail.kafue.example",
        "DOMAIN:kafue.example",
        "EMAIL:ruth.phiri@other.example",
        "PHONE:+260977123456",
        "PHONE:+260966000111",
        "CHANNEL_ID:+260966000111",
        "CHANNEL_ID:psid-42",
      ]),
    );
    expect(dncKeysFor({})).toEqual([]);
  });

  it("matches on email, phone, a parent domain or a channel id, and nothing else", () => {
    expect(blockedBy([{ kind: "EMAIL", value: "ruth@mail.kafue.example" }], person)?.kind).toBe(
      "EMAIL",
    );
    expect(blockedBy([{ kind: "PHONE", value: "+260966000111" }], person)?.kind).toBe("PHONE");
    expect(blockedBy([{ kind: "DOMAIN", value: "kafue.example" }], person)?.kind).toBe("DOMAIN");
    expect(blockedBy([{ kind: "CHANNEL_ID", value: "psid-42" }], person)?.kind).toBe("CHANNEL_ID");
    expect(blockedBy([{ kind: "DOMAIN", value: "afue.example" }], person)).toBeNull();
    expect(blockedBy([], person)).toBeNull();
  });

  it("an opt-out lists the person, never their whole domain", () => {
    expect(optOutKeys(person).some((k) => k.kind === "DOMAIN")).toBe(false);
    expect(optOutKeys(person).length).toBeGreaterThan(0);
  });
});

describe("parseDncImport", () => {
  it("reads bare values, kind,value and kind,value,reason, skipping a header", () => {
    const { entries, problems } = parseDncImport(
      [
        "kind,value,reason",
        "ruth@kafue.example",
        "0977 123 456",
        "kafue.example",
        'channel id,PSID-9,"asked, by phone"',
        "EMAIL,Chanda@Kafue.example",
        "ruth@kafue.example",
        "# a comment",
        "",
        "who knows",
        "phone,abc",
      ].join("\n"),
    );
    expect(entries).toEqual([
      { kind: "EMAIL", value: "ruth@kafue.example", reason: null },
      { kind: "PHONE", value: "+260977123456", reason: null },
      { kind: "DOMAIN", value: "kafue.example", reason: null },
      { kind: "CHANNEL_ID", value: "psid-9", reason: "asked, by phone" },
      { kind: "EMAIL", value: "chanda@kafue.example", reason: null },
    ]);
    expect(problems).toEqual([
      { line: 10, text: "who knows", reason: "UNKNOWN_KIND" },
      { line: 11, text: "phone,abc", reason: "INVALID" },
    ]);
  });

  it("skips a value header and reads tabs and semicolons", () => {
    const { entries } = parseDncImport('email;reason\n"a@b.example";x\nphone\t0977123456');
    expect(entries.map((e) => e.value)).toEqual(["a@b.example", "+260977123456"]);
    const bare = parseDncImport("value\na@b.example");
    expect(bare.entries.map((e) => e.value)).toEqual(["a@b.example"]);
    expect(bare.problems).toEqual([]);
  });

  it("stops at 2,000 lines and says so once", () => {
    const text = Array.from({ length: 2005 }, (_, i) => `p${i}@kafue.example`).join("\n");
    const { entries, problems } = parseDncImport(text);
    expect(entries).toHaveLength(2000);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.reason).toBe("LIMIT");
  });

  it("guesses only what it can tell", () => {
    expect(guessDncKind("+260 977 123 456")).toBe("PHONE");
    expect(guessDncKind("kafue.example")).toBe("DOMAIN");
    expect(guessDncKind("PSID-1")).toBeNull();
  });
});

describe("retention", () => {
  it("is 90 days by default for every kind", () => {
    for (const kind of Object.keys(RETENTION) as (keyof typeof RETENTION)[]) {
      expect(retentionDays(kind)).toBe(90);
      expect(RETENTION[kind].minDays).toBeLessThanOrEqual(90);
      expect(RETENTION[kind].maxDays).toBeGreaterThanOrEqual(90);
    }
  });

  it("takes an organisation's period within the limits", () => {
    expect(retentionDays("REJECTED_LEADS", { REJECTED_LEADS: 60 })).toBe(60);
    expect(retentionDays("REJECTED_LEADS", { REJECTED_LEADS: 1 })).toBe(30);
    expect(retentionDays("REJECTED_LEADS", { REJECTED_LEADS: 9999 })).toBe(365);
    expect(retentionDays("PAGE_TEXT", { PAGE_TEXT: Number.NaN })).toBe(90);
  });

  it("gives each kind its cutoff", () => {
    const now = new Date("2026-12-03T00:00:00.000Z");
    const cut = retentionCutoffs(now, { RAW_INTAKE: 30 });
    expect(cut.REJECTED_LEADS.toISOString()).toBe("2026-09-04T00:00:00.000Z");
    expect(cut.RAW_INTAKE.toISOString()).toBe("2026-11-03T00:00:00.000Z");
  });
});

describe("erase helpers", () => {
  const person = {
    names: ["Ruth Phiri"],
    emails: ["ruth@kafue.example"],
    phones: ["+260977123456"],
  };

  it("finds a quote that names the person by full name, email or phone", () => {
    expect(mentionsPerson("Contact Ruth Phiri, CFO", person)).toBe(true);
    expect(mentionsPerson("Write to RUTH@kafue.example", person)).toBe(true);
    expect(mentionsPerson("Call 0977 123 456", person)).toBe(true);
    expect(mentionsPerson("Ruth joined the board", person)).toBe(false);
    expect(mentionsPerson("A new fibre tender", person)).toBe(false);
    expect(mentionsPerson(null, person)).toBe(false);
  });

  it("drops decision-maker suggestions and personal provenance, keeps company facts", () => {
    expect(
      withoutPersonalEnrichment({
        decisionMakers: { value: [{ name: "Ruth Phiri" }], at: "x" },
        email: { value: "ruth@kafue.example", at: "x" },
        sector: { value: "RETAIL", at: "x" },
      }),
    ).toEqual({ sector: { value: "RETAIL", at: "x" } });
    expect(withoutPersonalEnrichment({ email: { value: "x", at: "x" } })).toBeNull();
    expect(withoutPersonalEnrichment(null)).toBeNull();
    expect(withoutPersonalEnrichment([1])).toBeNull();
  });

  it("records where each personal field came from", () => {
    const at = new Date("2026-12-03T08:00:00.000Z");
    expect(
      personalProvenance(
        { contactName: "Ruth Phiri", email: "ruth@kafue.example", phone: null },
        { channel: "WHATSAPP", sourceKey: "whatsapp", at },
        "Unknown",
      ),
    ).toEqual({
      contactName: {
        value: "Ruth Phiri",
        url: null,
        quote: null,
        at: at.toISOString(),
        source: "WHATSAPP:whatsapp",
      },
      email: {
        value: "ruth@kafue.example",
        url: null,
        quote: null,
        at: at.toISOString(),
        source: "WHATSAPP:whatsapp",
      },
    });
    expect(
      personalProvenance(
        { contactName: "Unknown", email: null, phone: "+260977123456" },
        { channel: "SMS", sourceKey: null, url: "https://x.example", at },
        "Unknown",
      ),
    ).toEqual({
      phone: {
        value: "+260977123456",
        url: "https://x.example",
        quote: null,
        at: at.toISOString(),
        source: "SMS",
      },
    });
  });
});

describe("readRetention", () => {
  it("keeps known kinds, clamped, and ignores the rest", () => {
    expect(readRetention({ REJECTED_LEADS: 45, PAGE_TEXT: 1, OTHER: 5, RAW_INTAKE: "x" })).toEqual({
      REJECTED_LEADS: 45,
      PAGE_TEXT: 7,
    });
    expect(readRetention(null)).toEqual({});
    expect(readRetention([1])).toEqual({});
  });
});
