import { describe, expect, it } from "vitest";

import { smsSize } from "@/modules/templates/service";

import {
  AT_RISK_HEALTH,
  ownReason,
  pickOwn,
  RECENT_REPLY_DAYS,
  acceptDraft,
  buildDraftPrompt,
  bestHour,
  CAMPAIGN_KEYS,
  CAMPAIGN_PLAYS,
  checkMessage,
  draftFallback,
  holdReason,
  inQuietHours,
  localClock,
  nextSendSlot,
  parseDraft,
  personalise,
  placeholdersIn,
  playOf,
  rankSuggestions,
  variantFor,
  type DraftFacts,
} from "./service";

describe("campaign plays", () => {
  it("has a play for every key, each with a message on every channel", () => {
    expect(CAMPAIGN_PLAYS.map((p) => p.key).sort()).toEqual([...CAMPAIGN_KEYS].sort());
    for (const p of CAMPAIGN_PLAYS) {
      for (const ch of ["sms", "email", "whatsapp"] as const) {
        expect(p.messages[ch].body.length).toBeGreaterThan(0);
        if (ch !== "sms") expect(p.messages[ch].subject.length).toBeGreaterThan(0);
      }
    }
  });

  it("uses only the fields each play has", () => {
    for (const p of CAMPAIGN_PLAYS) {
      const allowed = new Set([
        "contact_first_name",
        "company",
        "sender_name",
        "owner_name",
        "meeting_link",
        ...p.fields,
      ]);
      for (const m of Object.values(p.messages)) {
        for (const f of placeholdersIn(`${m.subject} ${m.body}`)) expect(allowed).toContain(f);
      }
    }
  });

  it("keeps every SMS template to one part once personalised with typical values", () => {
    for (const p of CAMPAIGN_PLAYS) {
      const text = personalise(p.messages.sms.body, {
        contact_first_name: "Ruth",
        company: "Kafue Foods",
        sender_name: "Natasha Mwanza",
        deal_name: "Head office fibre",
        renewal_date: "30 Jan 2027",
        product: "Managed Wi-Fi",
      });
      expect(smsSize(text).segments, p.key).toBeLessThanOrEqual(1);
    }
  });
});

describe("rankSuggestions", () => {
  it("drops empty plays and puts the biggest first, ties in table order", () => {
    const out = rankSuggestions({ renewals: 4, new_leads: 4, upsell: 9, at_risk: 0 });
    expect(out.map((s) => s.key)).toEqual(["upsell", "new_leads", "renewals"]);
    expect(out[0]).toMatchObject({ count: 9, goal: "upsell", audience: "contacts" });
  });

  it("says what happens to a lead after an intro", () => {
    expect(rankSuggestions({ new_leads: 1 })[0]!.after).toMatch(/Contacted/);
  });
});

describe("personalise", () => {
  it("fills each field and gives a neutral word for a missing one", () => {
    expect(personalise("Hi {{contact_first_name}} at {{ company }}", { company: "Acme" })).toBe(
      "Hi there at Acme",
    );
  });

  it("leaves a placeholder that is not a field alone", () => {
    expect(personalise("Hi {{nickname}}", {})).toBe("Hi {{nickname}}");
  });
});

describe("parseDraft", () => {
  it("reads the subject line of an email draft", () => {
    expect(parseDraft("Subject: Renewal\n\nHi there.", "email")).toEqual({
      subject: "Renewal",
      body: "Hi there.",
    });
  });
  it("keeps an SMS whole", () => {
    expect(parseDraft("Subject: x\n\nHi", "sms").body).toBe("Subject: x\n\nHi");
  });
});

describe("a draft limited to the placeholders its people can fill (form follow-up)", () => {
  const facts: DraftFacts = {
    play: null,
    channel: "sms",
    organisation: "Luangwa Networks",
    goal: "Thank the people who filled in our form",
    fields: ["contact_first_name", "sender_name", "meeting_link"],
  };

  it("refuses a Brutus draft that uses a placeholder outside the list", () => {
    const r = acceptDraft("Hi {{contact_first_name}}, can we help {{company}}?", facts);
    expect(r).toEqual({ ok: false, reason: "unknown placeholder" });
  });

  it("falls back to a message with no company when the company is not allowed", () => {
    for (const channel of ["sms", "email"] as const) {
      const m = draftFallback({ ...facts, channel });
      expect(`${m.subject} ${m.body}`).not.toContain("{{company}}");
      expect(m.body).toContain("{{contact_first_name}}");
    }
  });

  it("keeps the company when everyone has one, and greets without a name when not", () => {
    expect(
      draftFallback({ ...facts, fields: ["contact_first_name", "company", "sender_name"] }).body,
    ).toContain("{{company}}");
    expect(draftFallback({ ...facts, fields: ["sender_name"] }).body).toMatch(/^Hi there,/);
  });

  it("lists only the allowed placeholders in the prompt", () => {
    const p = buildDraftPrompt(facts);
    expect(p).toContain("{{meeting_link}}");
    expect(p).not.toContain("{{company}} (");
  });

  it("gives Brutus the brand kit's facts and what to avoid, only when there is a kit", () => {
    const brand = {
      facts: ["Tone of voice: Warm", "Product: Fibre 100, K4,500 a month"],
      avoid: ["Never use these words: cheap"],
    };
    const p = buildDraftPrompt({ ...facts, brand });
    expect(p).toContain("Write in the voice of the brand kit below");
    expect(p).toContain("Never use these words: cheap");
    expect(p).toContain("Product: Fibre 100, K4,500 a month");
    expect(buildDraftPrompt(facts)).not.toContain("brand kit");
    expect(buildDraftPrompt({ ...facts, brand: { facts: [], avoid: [] } })).not.toContain(
      "brand kit",
    );
  });
});

describe("acceptDraft", () => {
  const facts: DraftFacts = {
    play: playOf("renewals"),
    channel: "email",
    organisation: "Luangwa Networks",
  };

  it("accepts a draft that uses this play's fields", () => {
    const r = acceptDraft(
      "Subject: Your renewal on {{renewal_date}}\n\nHi {{contact_first_name}}, can we review {{company}}'s service before then?\n\n{{sender_name}}",
      facts,
    );
    expect(r.ok).toBe(true);
  });

  it("refuses a field the play does not have", () => {
    const r = acceptDraft("Subject: Hi\n\nHi {{contact_first_name}}, about {{deal_name}}?", facts);
    expect(r).toEqual({ ok: false, reason: "unknown placeholder" });
  });

  it("refuses an invented number", () => {
    const r = acceptDraft(
      "Subject: Hi\n\nRenew now and save 20 percent, {{contact_first_name}}.",
      facts,
    );
    expect(r).toEqual({ ok: false, reason: "number not in the facts" });
  });

  it("accepts a price the brand kit gives, and not one it does not", () => {
    // Ends on a question, not a sign-off: the facts check reads only a finished text.
    const draft =
      "Subject: Fibre 100\n\nHi {{contact_first_name}}, Fibre 100 is K4,500 a month. Shall we talk?";
    const brand = { facts: ["Product: Fibre 100, K4,500 a month"], avoid: [] };
    expect(acceptDraft(draft, { ...facts, brand }).ok).toBe(true);
    expect(acceptDraft(draft, facts).ok).toBe(false);
  });

  it("refuses an email without a subject", () => {
    expect(acceptDraft("Hi {{contact_first_name}}, shall we talk?", facts)).toEqual({
      ok: false,
      reason: "no subject",
    });
  });

  it("refuses an SMS over 160 characters", () => {
    const r = acceptDraft("Hi {{contact_first_name}}, " + "a".repeat(170) + ".", {
      ...facts,
      channel: "sms",
    });
    expect(r).toEqual({ ok: false, reason: "too long" });
  });

  it("falls back to the play's own message, or a plain check-in with no play", () => {
    expect(draftFallback({ play: playOf("upsell"), channel: "sms" })).toBe(
      playOf("upsell").messages.sms,
    );
    expect(draftFallback({ play: null, channel: "email" }).subject).toBe("Checking in");
  });
});

describe("timing", () => {
  it("handles quiet hours that cross midnight", () => {
    expect(inQuietHours(20, 19, 7)).toBe(true);
    expect(inQuietHours(6, 19, 7)).toBe(true);
    expect(inQuietHours(7, 19, 7)).toBe(false);
    expect(inQuietHours(12, 12, 14)).toBe(true);
    expect(inQuietHours(12, 9, 9)).toBe(false);
  });

  const zone = { quietStart: 19, quietEnd: 7, timeZone: "Africa/Lusaka" };

  it("sends now inside working hours", () => {
    const tue10 = new Date("2026-12-08T08:00:00Z"); // 10:00 in Lusaka
    expect(nextSendSlot(tue10, zone)).toEqual(tue10);
  });

  it("moves a send at night to 07:00 the next working morning", () => {
    const tue21 = new Date("2026-12-08T19:00:00Z"); // 21:00
    const slot = nextSendSlot(tue21, zone);
    expect(slot.toISOString()).toBe("2026-12-09T05:00:00.000Z");
    expect(localClock(slot, "Africa/Lusaka").hour).toBe(7);
  });

  it("skips the weekend", () => {
    const sat = new Date("2026-12-12T10:00:00Z");
    expect(localClock(nextSendSlot(sat, zone), "Africa/Lusaka").weekday).toBe(1);
  });

  it("finds a set hour for best-time sends", () => {
    const slot = nextSendSlot(new Date("2026-12-08T08:30:00Z"), zone, { hour: 15 });
    expect(slot.toISOString()).toBe("2026-12-08T13:00:00.000Z");
  });

  it("picks the hour with the best reply rate, or 10:00 with too little data", () => {
    expect(bestHour([{ weekday: 1, hour: 9, sent: 5, replied: 4 }])).toBe(10);
    expect(
      bestHour([
        { weekday: 1, hour: 9, sent: 10, replied: 1 },
        { weekday: 2, hour: 14, sent: 10, replied: 6 },
        { weekday: 3, hour: 16, sent: 2, replied: 2 },
      ]),
    ).toBe(14);
  });
});

describe("variantFor", () => {
  it("gives the same person the same version, and splits a crowd roughly in half", () => {
    expect(variantFor("s", "p1")).toBe(variantFor("s", "p1"));
    const ids = Array.from({ length: 400 }, (_, i) => `id${i}`);
    const a = ids.filter((id) => variantFor("seed", id) === "A").length;
    expect(a).toBeGreaterThan(150);
    expect(a).toBeLessThan(250);
  });
});

describe("holdReason", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  const clear = {
    lastCampaignAt: null,
    inSequence: false,
    openCase: false,
    needsConsent: false,
    consent: false,
  };

  it("lets a person through when nothing holds them", () => {
    expect(holdReason(clear, 3, now)).toBeNull();
  });

  it("names each hold", () => {
    expect(holdReason({ ...clear, needsConsent: true }, 3, now)).toMatch(/consent/);
    expect(holdReason({ ...clear, openCase: true }, 3, now)).toMatch(/support case/);
    expect(holdReason({ ...clear, inSequence: true }, 3, now)).toMatch(/sequence/);
    expect(holdReason({ ...clear, lastCampaignAt: new Date("2026-12-06T10:00:00Z") }, 3, now)).toBe(
      "Messaged by a campaign 2 days ago",
    );
  });

  it("lets a person through once the cap has passed", () => {
    expect(
      holdReason({ ...clear, lastCampaignAt: new Date("2026-12-01T10:00:00Z") }, 3, now),
    ).toBeNull();
  });
});

describe("checkMessage", () => {
  it("warns about a long SMS, a missing call to action and spam words", () => {
    const notes = checkMessage(
      { subject: "", body: `FREE offer. ${"x".repeat(200)}` },
      "sms",
      smsSize,
    ).map((n) => n.text);
    expect(notes.some((t) => /SMS parts/.test(t))).toBe(true);
    expect(notes.some((t) => /call to action/.test(t))).toBe(true);
    expect(notes.some((t) => /spam: free/.test(t))).toBe(true);
    expect(notes.some((t) => /Not personalised/.test(t))).toBe(true);
  });

  it("is quiet for a good message", () => {
    expect(
      checkMessage(
        { subject: "", body: "Hi {{contact_first_name}}, could we talk this week?" },
        "sms",
        smsSize,
      ),
    ).toEqual([]);
  });
});

describe("comms extras", async () => {
  const { aggregateSendTimes, bestChannel, isSilentLead } = await import("./service");
  const now = new Date("2026-12-04T10:00:00Z");

  it("offers a lead for disqualifying only after a week of silence", () => {
    const old = new Date("2026-11-25T10:00:00Z");
    expect(isSilentLead({ sentAt: old, repliedAt: null, leadStatus: "CONTACTED" }, now)).toBe(true);
    expect(isSilentLead({ sentAt: old, repliedAt: now, leadStatus: "CONTACTED" }, now)).toBe(false);
    expect(isSilentLead({ sentAt: old, repliedAt: null, leadStatus: "QUALIFIED" }, now)).toBe(
      false,
    );
    expect(
      isSilentLead(
        { sentAt: new Date("2026-12-01T10:00:00Z"), repliedAt: null, leadStatus: "NEW" },
        now,
      ),
    ).toBe(false);
    expect(isSilentLead({ sentAt: null, repliedAt: null, leadStatus: "NEW" }, now)).toBe(false);
  });

  it("counts sends and replies by local weekday and hour", () => {
    // 07:30 UTC is 09:30 in Lusaka on Friday 4 December.
    const at = new Date("2026-12-04T07:30:00Z");
    expect(
      aggregateSendTimes(
        [
          { channel: "SMS", sentAt: at, repliedAt: now },
          { channel: "SMS", sentAt: at, repliedAt: null },
          { channel: "EMAIL", sentAt: at, repliedAt: null },
        ],
        "Africa/Lusaka",
      ),
    ).toEqual([
      { channel: "SMS", weekday: 5, hour: 9, sent: 2, replied: 1 },
      { channel: "EMAIL", weekday: 5, hour: 9, sent: 1, replied: 0 },
    ]);
  });

  it("picks the channel a person answers on, if they can be reached there", () => {
    const h = [
      { channel: "sms" as const, sent: 4, replied: 1 },
      { channel: "whatsapp" as const, sent: 3, replied: 2 },
      { channel: "email" as const, sent: 1, replied: 1 },
    ];
    expect(bestChannel(h, { email: true, phone: true })).toBe("whatsapp");
    expect(bestChannel(h, { email: true, phone: false })).toBeNull();
    expect(bestChannel([], { email: true, phone: true })).toBeNull();
  });
});

describe("own messages", () => {
  const calm = {
    openCases: 0,
    urgentCases: 0,
    lifecycle: "ACTIVE",
    healthScore: 0.9,
    daysSinceReply: null,
  };

  it("gives a calm account the shared message", () => {
    expect(ownReason(calm)).toBeNull();
  });

  it("writes to an account with an open support case, saying why", () => {
    const r = ownReason({ ...calm, openCases: 2, urgentCases: 1 });
    expect(r?.key).toBe("support");
    expect(r?.reason).toMatch(/2 open support cases, 1 urgent/);
    expect(r?.facts).toContain("Open support cases: 2");
  });

  it("treats low health as at risk even when the lifecycle is active", () => {
    expect(ownReason({ ...calm, healthScore: AT_RISK_HEALTH - 0.01 })?.key).toBe("at_risk");
    expect(ownReason({ ...calm, lifecycle: "AT_RISK" })?.key).toBe("at_risk");
  });

  it("follows on when they wrote recently, not when it was long ago", () => {
    expect(ownReason({ ...calm, daysSinceReply: RECENT_REPLY_DAYS })?.key).toBe("in_conversation");
    expect(ownReason({ ...calm, daysSinceReply: RECENT_REPLY_DAYS + 1 })).toBeNull();
  });

  it("puts support before at risk when both apply", () => {
    expect(ownReason({ ...calm, openCases: 1, lifecycle: "AT_RISK" })?.key).toBe("support");
  });

  it("picks the most pressing people first and stops at the cap", () => {
    const people = [
      { id: "a", signals: { ...calm, daysSinceReply: 1 } },
      { id: "b", signals: calm },
      { id: "c", signals: { ...calm, openCases: 1 } },
      { id: "d", signals: { ...calm, lifecycle: "AT_RISK" } },
    ];
    expect(pickOwn(people).map((p) => p.id)).toEqual(["c", "d", "a"]);
    expect(pickOwn(people, 2).map((p) => p.id)).toEqual(["c", "d"]);
  });
});

describe("holdReason with an own message", () => {
  const f = {
    lastCampaignAt: null,
    inSequence: false,
    openCase: true,
    needsConsent: false,
    consent: true,
  };
  it("holds an account with an open case from the shared message", () => {
    expect(holdReason(f, 7, new Date())).toBe("Has an open support case");
  });
  it("lets a message written for them through", () => {
    expect(holdReason({ ...f, ownMessage: true }, 7, new Date())).toBeNull();
  });
});
