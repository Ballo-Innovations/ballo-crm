import { describe, expect, it } from "vitest";

import {
  asEnrichment,
  clampConfidence,
  confidenceBand,
  enrichedFields,
  parseReviewParams,
  reviewParamsToQuery,
  reviewScope,
  sourceLabel,
  companySearchWord,
  evidenceToAdd,
  fillEnrichment,
  identitiesFor,
  idsInText,
  intakeStatus,
  isReviewFirst,
  lawfulBasisFor,
  lookAlikeReason,
  messagesToStore,
  normaliseCompanyName,
  normaliseIdentity,
  readMergeSuggestions,
  sameCompany,
  signalWindowStart,
  sourceKeyFor,
  withinSignalWindow,
  withMergeSuggestions,
  withoutMergeSuggestions,
} from "./service";
import {
  DEFAULT_THRESHOLD,
  EVIDENCE_MAX,
  MERGE_SUGGESTIONS_KEY,
  REJECT_REASONS,
  SNIPPET_MAX,
  bulkReviewSchema,
} from "./types";

// E13-03 intake v2: the pure rules, from the ticket's acceptance criteria and the lead engine
// spec (docs/01-product/05-lead-engine-spec.md, sections 1, 3, 4, 5).
const NOW = new Date("2026-12-03T08:00:00.000Z");
const DAY = 86_400_000;

describe("Suggested or New (spec section 1, step 9)", () => {
  it("is SUGGESTED for a review-first source, whatever the confidence", () => {
    expect(intakeStatus({ sourceKey: "tenders", confidence: 100, threshold: 70 })).toBe(
      "SUGGESTED",
    );
    expect(intakeStatus({ sourceKey: "winback", confidence: null })).toBe("SUGGESTED");
  });

  it("is SUGGESTED under the source's threshold and NEW at or above it", () => {
    expect(intakeStatus({ sourceKey: "whatsapp", confidence: 69 })).toBe("SUGGESTED");
    expect(intakeStatus({ sourceKey: "whatsapp", confidence: 70 })).toBe("NEW");
    expect(intakeStatus({ sourceKey: "whatsapp", confidence: 75, threshold: 80 })).toBe(
      "SUGGESTED",
    );
    expect(intakeStatus({ sourceKey: "whatsapp", confidence: 75, threshold: null })).toBe("NEW");
    expect(DEFAULT_THRESHOLD).toBe(70);
  });

  it("is NEW for an item that states no confidence (every E9-09 channel)", () => {
    expect(intakeStatus({ sourceKey: "web-form", confidence: undefined })).toBe("NEW");
    expect(intakeStatus({ sourceKey: null, confidence: null })).toBe("NEW");
  });

  it("follows the Review-first column of the spec's source table", () => {
    for (const key of ["web-form", "email", "sms", "api", "whatsapp", "renewals", "referral"]) {
      expect(isReviewFirst(key)).toBe(false);
    }
    for (const key of ["winback", "csv-import", "tenders", "news", "intent", "x", "mailbox"]) {
      expect(isReviewFirst(key)).toBe(true);
    }
    expect(isReviewFirst("no-such-source")).toBe(false);
    expect(isReviewFirst(null)).toBe(false);
  });

  it("clamps confidence to 0 to 100 and drops a non-number", () => {
    expect(clampConfidence(120)).toBe(100);
    expect(clampConfidence(-5)).toBe(0);
    expect(clampConfidence(72.4)).toBe(72);
    expect(clampConfidence(Number.NaN)).toBeNull();
    expect(clampConfidence(undefined)).toBeNull();
  });

  it("gives the E9-09 channels their source key and keeps a given one", () => {
    expect(sourceKeyFor("WEB_FORM", null)).toBe("web-form");
    expect(sourceKeyFor("EMAIL", undefined)).toBe("email");
    expect(sourceKeyFor("SMS", "")).toBe("sms");
    expect(sourceKeyFor("API", null)).toBe("api");
    expect(sourceKeyFor("TENDER", " tenders ")).toBe("tenders");
    expect(sourceKeyFor("WHATSAPP", null)).toBeNull();
  });
});

describe("lawful basis (spec section 9)", () => {
  it("is ASKED_US when the person reached out, EXISTING_CUSTOMER on an account, else a listing", () => {
    expect(lawfulBasisFor("WHATSAPP", "NEW_BUSINESS")).toBe("ASKED_US");
    expect(lawfulBasisFor("WEB_FORM", "NEW_BUSINESS")).toBe("ASKED_US");
    expect(lawfulBasisFor("TENDER", "NEW_BUSINESS")).toBe("PUBLIC_BUSINESS_LISTING");
    expect(lawfulBasisFor("SIGNAL", "RENEWAL")).toBe("EXISTING_CUSTOMER");
  });
});

describe("matching a company", () => {
  it("ignores case, punctuation and legal suffixes", () => {
    expect(normaliseCompanyName("The Kafue-Foods Co. Ltd")).toBe("kafue foods");
    expect(normaliseCompanyName("Kafue Foods Limited")).toBe("kafue foods");
    expect(normaliseCompanyName("Mwila & Sons PLC")).toBe("mwila sons");
    expect(normaliseCompanyName(null)).toBe("");
    expect(sameCompany("Kafue Foods Ltd", "KAFUE FOODS")).toBe(true);
    expect(sameCompany("Kafue Foods", "Kafue Fish")).toBe(false);
  });

  it("never matches an empty name or the placeholder", () => {
    expect(sameCompany("Ltd", "Ltd")).toBe(false);
    expect(sameCompany("Unknown company", "Unknown company", "Unknown company")).toBe(false);
  });

  it("narrows a search by the first real word", () => {
    expect(companySearchWord("The Kafue Foods Ltd")).toBe("kafue");
    expect(companySearchWord("Ltd")).toBeNull();
    expect(companySearchWord("A")).toBeNull();
  });

  it("merges a second signal only within 30 days", () => {
    expect(withinSignalWindow(new Date(NOW.getTime() - 29 * DAY), NOW)).toBe(true);
    expect(withinSignalWindow(new Date(NOW.getTime() - 30 * DAY), NOW)).toBe(true);
    expect(withinSignalWindow(new Date(NOW.getTime() - 31 * DAY), NOW)).toBe(false);
    expect(signalWindowStart(NOW).toISOString()).toBe("2026-11-03T08:00:00.000Z");
  });
});

describe("evidence (spec section 5)", () => {
  const row = (url: string | null, snippet = "Tender for fibre to 12 sites") => ({
    url,
    title: " Notice ",
    snippet,
    kind: "notice",
  });

  it("keeps url, title and quote, cuts the quote to 500 characters and stamps the time", () => {
    const [r] = evidenceToAdd([], [row("https://x.zm/t/1", "q".repeat(900))], NOW);
    expect(r).toEqual({
      url: "https://x.zm/t/1",
      title: "Notice",
      snippet: "q".repeat(SNIPPET_MAX),
      kind: "NOTICE",
      capturedAt: NOW,
    });
  });

  it("stores a URL once, also against what the lead holds, and drops empty quotes", () => {
    const rows = evidenceToAdd(
      [{ url: "https://x.zm/a" }],
      [row("https://x.zm/a"), row("https://x.zm/b"), row("https://x.zm/b"), row(null, "  ")],
      NOW,
    );
    expect(rows.map((r) => r.url)).toEqual(["https://x.zm/b"]);
  });

  it("keeps at most 20 rows per lead", () => {
    const many = Array.from({ length: 30 }, (_, i) => row(`https://x.zm/${i}`));
    expect(evidenceToAdd([], many, NOW)).toHaveLength(EVIDENCE_MAX);
    const held = Array.from({ length: 18 }, (_, i) => ({ url: `https://y.zm/${i}` }));
    expect(evidenceToAdd(held, many, NOW)).toHaveLength(2);
    expect(evidenceToAdd(held, null, NOW)).toEqual([]);
  });

  it("keeps the date the source gave and defaults an empty kind to PAGE", () => {
    const seen = new Date("2026-11-30T00:00:00Z");
    const [r] = evidenceToAdd([], [{ snippet: "x", kind: " ", capturedAt: seen }], NOW);
    expect(r).toMatchObject({ url: null, title: null, kind: "PAGE", capturedAt: seen });
  });
});

describe("messages", () => {
  it("stores the item's own message as one inbound message under its reference", () => {
    expect(messagesToStore({ message: " Hello ", channelRef: "wamid.1" }, NOW)).toEqual([
      { direction: "IN", body: "Hello", externalId: "wamid.1", sentAt: NOW },
    ]);
    expect(messagesToStore({ message: null }, NOW)).toEqual([]);
  });

  it("stores a carried conversation instead, dropping empty bodies", () => {
    const sent = new Date("2026-12-02T10:00:00Z");
    expect(
      messagesToStore(
        {
          message: "ignored",
          messages: [
            { direction: "IN", body: "Hi", externalId: "m1", sentAt: sent },
            { direction: "OUT", body: "Hello, how can we help?" },
            { direction: "IN", body: "   " },
          ],
        },
        NOW,
      ),
    ).toEqual([
      { direction: "IN", body: "Hi", externalId: "m1", sentAt: sent },
      { direction: "OUT", body: "Hello, how can we help?", externalId: null, sentAt: NOW },
    ]);
  });
});

describe("identities", () => {
  it("normalises each kind of id", () => {
    expect(normaliseIdentity("EMAIL", " Ruth@Kafue.ZM ")).toBe("ruth@kafue.zm");
    expect(normaliseIdentity("EMAIL", "nope")).toBeNull();
    expect(normaliseIdentity("PHONE", "0977 123 456")).toBe("+260977123456");
    expect(normaliseIdentity("WHATSAPP", "260977123456")).toBe("+260977123456");
    expect(normaliseIdentity("X", "@KafueFoods")).toBe("kafuefoods");
    expect(normaliseIdentity("INSTAGRAM", "@@")).toBeNull();
    expect(normaliseIdentity("MESSENGER", " 1234567890 ")).toBe("1234567890");
    expect(normaliseIdentity("LINKEDIN", "  ")).toBeNull();
  });

  it("lists the person's email, phone and channel ids once each", () => {
    expect(
      identitiesFor({ email: "ruth@kafue.zm", phone: "+260977123456" }, [
        { kind: "WHATSAPP", value: "+260 97 712 3456" },
        { kind: "EMAIL", value: "RUTH@kafue.zm" },
        { kind: "X", value: "@ruth" },
        { kind: "PHONE", value: "bad" },
      ]),
    ).toEqual([
      { kind: "EMAIL", value: "ruth@kafue.zm" },
      { kind: "PHONE", value: "+260977123456" },
      { kind: "WHATSAPP", value: "+260977123456" },
      { kind: "X", value: "ruth" },
    ]);
    expect(identitiesFor({ email: null, phone: null }, null)).toEqual([]);
  });

  it("finds emails and phone numbers written in a message", () => {
    expect(idsInText("I wrote before from peter@solar.zm, or call 0966 111 222.")).toEqual([
      { kind: "EMAIL", value: "peter@solar.zm" },
      { kind: "PHONE", value: "+260966111222" },
    ]);
    expect(idsInText("Order 12 of 2026")).toEqual([]);
    expect(idsInText(null)).toEqual([]);
  });
});

describe("look-alike leads", () => {
  const placeholders = { company: "Unknown company", contactName: "Unknown contact" };

  it("suggests a merge for the same name and company", () => {
    expect(
      lookAlikeReason(
        { contactName: "Ruth  Phiri", company: "Kafue Foods Ltd" },
        { contactName: "ruth phiri", company: "Kafue Foods" },
        placeholders,
      ),
    ).toBe("SAME_NAME_AND_COMPANY");
  });

  it("does not for another name, another company or placeholders", () => {
    const a = { contactName: "Ruth Phiri", company: "Kafue Foods" };
    expect(lookAlikeReason(a, { ...a, contactName: "Mary Zulu" }, placeholders)).toBeNull();
    expect(lookAlikeReason(a, { ...a, company: "Kitwe Foods" }, placeholders)).toBeNull();
    const unknown = { contactName: "Unknown contact", company: "Kafue Foods" };
    expect(lookAlikeReason(unknown, unknown, placeholders)).toBeNull();
    const noCompany = { contactName: "Ruth Phiri", company: "Unknown company" };
    expect(lookAlikeReason(noCompany, noCompany, placeholders)).toBeNull();
  });

  it("stores suggestions on the enrichment, each lead once, and reads them back", () => {
    const one = withMergeSuggestions(
      { sector: { value: "MINING", at: "x" } },
      [{ leadId: "l1", reason: "ID_IN_MESSAGE" }],
      NOW,
    );
    const two = withMergeSuggestions(
      one,
      [
        { leadId: "l1", reason: "SAME_NAME_AND_COMPANY" },
        { leadId: "l2", reason: "SAME_NAME_AND_COMPANY" },
      ],
      NOW,
    );
    expect(readMergeSuggestions(two)).toEqual([
      { leadId: "l1", reason: "ID_IN_MESSAGE" },
      { leadId: "l2", reason: "SAME_NAME_AND_COMPANY" },
    ]);
    expect(two.sector).toEqual({ value: "MINING", at: "x" });
    expect(two[MERGE_SUGGESTIONS_KEY]!.at).toBe(NOW.toISOString());
  });

  it("reads nothing from an empty or malformed enrichment", () => {
    expect(readMergeSuggestions(null)).toEqual([]);
    expect(readMergeSuggestions([1, 2])).toEqual([]);
    expect(readMergeSuggestions({ [MERGE_SUGGESTIONS_KEY]: { value: "x", at: "" } })).toEqual([]);
    expect(
      readMergeSuggestions({ [MERGE_SUGGESTIONS_KEY]: { value: [null, { leadId: 1 }], at: "" } }),
    ).toEqual([]);
  });

  it("drops suggestions for leads that were merged", () => {
    const e = withMergeSuggestions(
      { sector: { value: "MINING", at: "x" } },
      [
        { leadId: "l1", reason: "ID_IN_MESSAGE" },
        { leadId: "l2", reason: "ID_IN_MESSAGE" },
      ],
      NOW,
    );
    expect(readMergeSuggestions(withoutMergeSuggestions(e, ["l1"]))).toEqual([
      { leadId: "l2", reason: "ID_IN_MESSAGE" },
    ]);
    expect(withoutMergeSuggestions(e, ["l1", "l2"])).toEqual({
      sector: { value: "MINING", at: "x" },
    });
    expect(withoutMergeSuggestions({ a: { value: 1, at: "" } }, ["l1"])).toEqual({
      a: { value: 1, at: "" },
    });
  });
});

describe("enrichment", () => {
  it("fills only empty fields, never overwriting a value already found", () => {
    const current = { sector: { value: "MINING", url: "https://a.zm", at: "t1" } };
    expect(
      fillEnrichment(current, {
        sector: { value: "BANKING", at: "t2" },
        town: { value: "Kitwe", quote: "Based in Kitwe", at: "t2" },
      }),
    ).toEqual({
      sector: { value: "MINING", url: "https://a.zm", at: "t1" },
      town: { value: "Kitwe", quote: "Based in Kitwe", at: "t2" },
    });
    expect(fillEnrichment(null, {})).toEqual({});
    expect(asEnrichment("text")).toEqual({});
  });
});

// E13-08: the review queue's pure parts.
describe("review queue params", () => {
  it("reads the view, search and filters from the URL and drops unknown values", () => {
    expect(
      parseReviewParams({
        view: "rejected",
        q: "  kafue ",
        source: "tenders,nope,news",
        kind: ["RENEWAL", "SOMETHING"],
        channel: "TENDER,FAX",
        confidence: "HIGH,LOW,HUGE",
        page: "2",
      }),
    ).toEqual({
      view: "rejected",
      q: "kafue",
      // In registry order.
      source: ["tenders", "news"],
      kind: ["RENEWAL"],
      channel: ["TENDER"],
      confidence: ["HIGH", "LOW"],
      page: 2,
      pageSize: 25,
    });
  });

  it("defaults to the suggested view and page 1", () => {
    const p = parseReviewParams({ view: "something", page: "-3" });
    expect(p).toMatchObject({ view: "suggested", page: 1, source: [], confidence: [] });
    expect(reviewParamsToQuery(p)).toEqual({ view: "suggested" });
  });

  it("round-trips through the URL", () => {
    const p = parseReviewParams({ view: "suggested", kind: "WINBACK", confidence: "MEDIUM" });
    expect(parseReviewParams(reviewParamsToQuery(p))).toEqual(p);
  });
});

describe("confidence bands", () => {
  it.each([
    [100, "HIGH"],
    [70, "HIGH"],
    [69, "MEDIUM"],
    [40, "MEDIUM"],
    [39, "LOW"],
    [0, "LOW"],
  ] as const)("puts %i in %s", (n, band) => {
    expect(confidenceBand(n)).toBe(band);
  });

  it("puts a lead with no confidence in no band", () => {
    expect(confidenceBand(null)).toBeNull();
  });
});

describe("who reviews suggestions", () => {
  it("is everyone's for managers and admins, own or unassigned for a rep, none for others", () => {
    expect(reviewScope({ id: "u", role: "ADMIN" })).toEqual({});
    expect(reviewScope({ id: "u", role: "MANAGER" })).toEqual({});
    expect(reviewScope({ id: "u", role: "REP" })).toEqual({
      OR: [{ ownerId: "u" }, { ownerId: null }],
    });
    expect(reviewScope({ id: "u", role: "MARKETING" })).toEqual({ id: { in: [] } });
    expect(reviewScope({ id: "u", role: "READONLY" })).toEqual({ id: { in: [] } });
  });
});

describe("enriched fields with their provenance", () => {
  it("lists each field with its value, link, quote and date, but not the merge suggestions", () => {
    expect(
      enrichedFields({
        town: { value: "Kitwe", url: "https://a.zm", quote: "in Kitwe", at: "2026-12-01" },
        products: { value: ["Fibre", "Cloud"], at: "2026-12-02" },
        empty: { value: "  " },
        [MERGE_SUGGESTIONS_KEY]: { value: [{ leadId: "x", reason: "ID_IN_MESSAGE" }], at: "x" },
      }),
    ).toEqual([
      { field: "town", value: "Kitwe", url: "https://a.zm", quote: "in Kitwe", at: "2026-12-01" },
      { field: "products", value: "Fibre, Cloud", url: null, quote: null, at: "2026-12-02" },
    ]);
  });

  it("is empty for a lead with nothing found", () => {
    expect(enrichedFields(null)).toEqual([]);
    expect(enrichedFields([1, 2])).toEqual([]);
  });
});

describe("review writes", () => {
  it("names a source by its registry label, or its key when unknown", () => {
    expect(sourceLabel("tenders")).toBe("Tenders");
    expect(sourceLabel("gone")).toBe("gone");
    expect(sourceLabel(null)).toBeNull();
  });

  it("offers a short list of reasons, none of them empty", () => {
    expect(REJECT_REASONS.length).toBeGreaterThanOrEqual(4);
    expect(REJECT_REASONS.length).toBeLessThanOrEqual(8);
    for (const r of REJECT_REASONS) expect(r.trim()).toBe(r);
  });

  it("needs a reason to bulk reject, and at most 100 leads", () => {
    expect(bulkReviewSchema.safeParse({ action: "accept", ids: ["a"] }).success).toBe(true);
    expect(bulkReviewSchema.safeParse({ action: "reject", ids: ["a"] }).success).toBe(false);
    expect(
      bulkReviewSchema.safeParse({ action: "reject", ids: ["a"], reason: "Too small" }).success,
    ).toBe(true);
    expect(bulkReviewSchema.safeParse({ action: "accept", ids: [] }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `l${i}`);
    expect(bulkReviewSchema.safeParse({ action: "accept", ids: many }).success).toBe(false);
  });
});
