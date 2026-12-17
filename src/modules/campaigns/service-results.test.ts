import { CampaignSendStatus, CampaignStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  AB_MIN_PER_VERSION,
  abVerdict,
  abVerdictText,
  addMonths,
  bucketOf,
  campaignAt,
  campaignMatches,
  capEndsAt,
  defaultPick,
  failureInWords,
  groupOf,
  heldInWords,
  isSilentLead,
  monthGrid,
  monthKey,
  monthOf,
  monthRange,
  monthTitle,
  nextBatch,
  outsideQuietHours,
  parseMonth,
  placeOnDays,
  playOf,
  playTitleIn,
  ratePct,
  reasonCounts,
  rulesLine,
  sortForGroup,
  STOPPED_REASON,
  summariseSends,
  whenFull,
  whenIn,
  whenText,
  type SendFacts,
} from "./service";

// The Campaigns page review (16 Dec 2026): what happened to each person, the A/B rule, when the
// next messages go, and the month view. Times are Lusaka (UTC+2) unless the test says otherwise.
const TZ = "Africa/Lusaka";
const at = (iso: string) => new Date(iso);
// Tue 15 Dec 2026, 10:40 in Lusaka.
const NOW = at("2026-12-15T08:40:00Z");
const DAY = 86_400_000;

function send(over: Partial<SendFacts> = {}): SendFacts {
  return {
    status: CampaignSendStatus.DELIVERED,
    reason: null,
    variant: null,
    sentAt: at("2026-12-14T08:00:00Z"),
    repliedAt: null,
    optedOutAt: null,
    createdLeadId: null,
    leadStatus: null,
    ...over,
  };
}

describe("where each person stands", () => {
  it("puts a message that went in replied, opted out or no reply, opted out winning", () => {
    const replied = at("2026-12-14T09:00:00Z");
    expect(bucketOf(send({ repliedAt: replied }))).toBe("REPLIED");
    expect(bucketOf(send({ repliedAt: replied, optedOutAt: replied }))).toBe("OPTED");
    expect(bucketOf(send({ status: CampaignSendStatus.SENT }))).toBe("NOREPLY");
  });

  it("keeps queued, failed and held back apart from the ones that went", () => {
    expect(bucketOf(send({ status: CampaignSendStatus.QUEUED }))).toBe("QUEUED");
    expect(bucketOf(send({ status: CampaignSendStatus.FAILED }))).toBe("FAILED");
    expect(bucketOf(send({ status: CampaignSendStatus.SKIPPED }))).toBe("HELD");
  });

  it("counts so the numbers add up, with reasons in words and the A/B split", () => {
    const sends: SendFacts[] = [
      send({ variant: "A", repliedAt: NOW }),
      send({ variant: "A", repliedAt: NOW, optedOutAt: NOW }),
      send({ variant: "B", status: CampaignSendStatus.SENT }),
      send({ variant: "B", repliedAt: NOW, createdLeadId: "lead1" }),
      send({ status: CampaignSendStatus.FAILED, reason: "Mailbox full (552)" }),
      send({ status: CampaignSendStatus.SKIPPED, reason: "Has an open support case" }),
      send({ status: CampaignSendStatus.SKIPPED, reason: "Has an open support case" }),
      send({ status: CampaignSendStatus.SKIPPED, reason: "No email on file" }),
      send({ status: CampaignSendStatus.SKIPPED, reason: STOPPED_REASON }),
      send({ status: CampaignSendStatus.QUEUED, variant: "A" }),
    ];
    const { counts, held, failed, variants } = summariseSends(sends, { variants: true, now: NOW });
    expect(counts).toMatchObject({
      total: 10,
      queued: 1,
      sent: 1,
      delivered: 3,
      reached: 4,
      failed: 1,
      held: 3,
      stopped: 1,
      replied: 2,
      optedOut: 1,
      noReply: 1,
      newLeads: 1,
    });
    expect(counts.queued + counts.reached + counts.failed + counts.held + counts.stopped).toBe(
      counts.total,
    );
    expect(counts.replied + counts.optedOut + counts.noReply).toBe(counts.reached);
    expect(held).toEqual([
      ["Has an open support case", 2],
      ["No email on file", 1],
    ]);
    expect(failed).toEqual([["Mailbox full", 1]]);
    // Replies among the messages that went; the opt-out is not a reply, the queued one not sent.
    expect(variants).toEqual([
      { key: "A", sent: 2, replied: 1 },
      { key: "B", sent: 2, replied: 1 },
    ]);
  });

  it("counts converted leads and silent ones, leaving out a lead that opted out", () => {
    const old = new Date(+NOW - 8 * DAY);
    const { counts, silent, variants } = summariseSends(
      [
        send({ sentAt: old, leadStatus: "CONTACTED" }),
        send({ sentAt: old, leadStatus: "NEW", optedOutAt: NOW }),
        send({ sentAt: old, leadStatus: "CONVERTED", repliedAt: NOW }),
        send({ sentAt: new Date(+NOW - DAY), leadStatus: "CONTACTED" }),
      ],
      { variants: false, now: NOW },
    );
    expect(counts.converted).toBe(1);
    expect(silent).toBe(1);
    expect(variants).toBeNull();
  });

  it("a lead that opted out is not silent", () => {
    const old = new Date(+NOW - 8 * DAY);
    const base = { sentAt: old, repliedAt: null, leadStatus: "CONTACTED" };
    expect(isSilentLead(base, NOW)).toBe(true);
    expect(isSilentLead({ ...base, optedOutAt: NOW }, NOW)).toBe(false);
  });
});

describe("reasons in words", () => {
  it("says why someone was held back plainly", () => {
    expect(heldInWords("Messaged by a campaign 2 days ago")).toBe(
      "Messaged by a campaign 2 days ago",
    );
    expect(heldInWords("Ruth Phiri is on the do-not-contact list, so SMS to them is off.")).toBe(
      "On the do-not-contact list",
    );
    expect(heldInWords("Has no phone number.")).toBe("No phone on file");
    expect(heldInWords("Mwila has no an email address, so Email is off.")).toBe("No email on file");
    expect(heldInWords("That lead is not available.")).toBe("No longer available");
    expect(heldInWords("No marketing consent on the account")).toBe(
      "No marketing consent on the account",
    );
    expect(heldInWords(null)).toBe("Not sent");
  });

  it("turns a provider's failure into words a person understands", () => {
    expect(failureInWords("Invalid number")).toBe("Number not in service");
    expect(failureInWords("550 5.1.1 User unknown")).toBe("Address not found");
    expect(failureInWords("Mailbox full")).toBe("Mailbox full");
    expect(failureInWords("The provider refused the message.")).toBe("The provider refused it");
    expect(failureInWords("The service did not answer.")).toBe(
      "The messaging service did not answer",
    );
    expect(failureInWords("Expired")).toBe("Not delivered");
    expect(failureInWords(null)).toBe("Not delivered");
    expect(failureInWords("Something odd.")).toBe("Something odd");
  });

  it("lists reasons most first, then by name", () => {
    expect(
      reasonCounts(
        new Map([
          ["b", 1],
          ["a", 1],
          ["c", 3],
        ]),
      ),
    ).toEqual([
      ["c", 3],
      ["a", 1],
      ["b", 1],
    ]);
  });

  it("shows rates whole, with a decimal under ten, and a dash when nothing went", () => {
    expect(ratePct(13, 34)).toBe("38%");
    expect(ratePct(1, 40)).toBe("2.5%");
    expect(ratePct(0, 12)).toBe("0%");
    expect(ratePct(3, 0)).toBe("-");
  });
});

describe("the A/B rule: 30 per version and a gap outside the 95% margin", () => {
  it("calls a clear winner", () => {
    const v = abVerdict({ key: "A", sent: 100, replied: 10 }, { key: "B", sent: 100, replied: 25 });
    expect(v).toEqual({ kind: "clear", lead: "B", gap: 15 });
    expect(abVerdictText(v)).toBe("Version B is ahead by 15 pts, a big enough gap to call it.");
  });

  it("will not call it with fewer than 30 people on a version", () => {
    const v = abVerdict({ key: "A", sent: 17, replied: 4 }, { key: "B", sent: 17, replied: 9 });
    expect(v).toMatchObject({ kind: "too_few", lead: "B", min: 17, even: true });
    expect(abVerdictText(v)).toBe(
      `Too close to call: 17 people got each version and the rule needs ${AB_MIN_PER_VERSION}. B is ahead by 29 pts so far.`,
    );
    const uneven = abVerdict(
      { key: "A", sent: 40, replied: 4 },
      { key: "B", sent: 29, replied: 9 },
    );
    expect(abVerdictText(uneven)).toContain("the smaller version went to 29 people");
  });

  it("keeps a small gap inside the margin of error, even with enough people", () => {
    const v = abVerdict({ key: "A", sent: 60, replied: 12 }, { key: "B", sent: 60, replied: 15 });
    expect(v).toEqual({ kind: "inside_margin", lead: "B", gap: 5 });
    expect(abVerdictText(v)).toBe(
      "Too close to call: B is ahead by 5 pts, inside the margin of error.",
    );
  });

  it("says when nothing has gone yet, and when the rates are the same", () => {
    const none = abVerdict({ key: "A", sent: 0, replied: 0 }, { key: "B", sent: 0, replied: 0 });
    expect(none).toEqual({ kind: "not_sent" });
    expect(abVerdictText(none, 612)).toContain("about 306 each");
    expect(abVerdictText(none)).toBe(
      "Not sent yet. People are split evenly between the two versions, and the split is kept so it can be checked later.",
    );
    const tie = abVerdict({ key: "A", sent: 30, replied: 3 }, { key: "B", sent: 30, replied: 3 });
    expect(abVerdictText(tie)).toBe("Both versions have the same reply rate so far.");
  });

  it("says less than a point for a tiny gap", () => {
    const v = abVerdict(
      { key: "A", sent: 1000, replied: 100 },
      { key: "B", sent: 1000, replied: 104 },
    );
    expect(abVerdictText(v)).toContain("less than 1 pt");
  });
});

describe("groups and order", () => {
  it("sorts statuses into the page's groups", () => {
    expect(groupOf(CampaignStatus.PENDING_APPROVAL)).toBe("WAIT");
    expect(groupOf(CampaignStatus.DRAFT)).toBe("DRAFT");
    expect(groupOf(CampaignStatus.SCHEDULED)).toBe("GOING");
    expect(groupOf(CampaignStatus.SENDING)).toBe("GOING");
    expect(groupOf(CampaignStatus.SENT)).toBe("SENT");
    expect(groupOf(CampaignStatus.CANCELLED)).toBe("STOPPED");
  });

  it("places a campaign at when it went, goes or was meant to go", () => {
    const base = {
      createdAt: at("2026-12-01T08:00:00Z"),
      scheduledAt: at("2026-12-03T08:00:00Z"),
      sentAt: at("2026-12-04T08:00:00Z"),
      startedAt: at("2026-12-03T08:01:00Z"),
    };
    expect(campaignAt({ ...base, status: CampaignStatus.SENT })).toEqual(base.startedAt);
    expect(campaignAt({ ...base, status: CampaignStatus.SENT, startedAt: null })).toEqual(
      base.sentAt,
    );
    expect(campaignAt({ ...base, status: CampaignStatus.SCHEDULED })).toEqual(base.scheduledAt);
    expect(
      campaignAt({ ...base, status: CampaignStatus.PENDING_APPROVAL, scheduledAt: null }),
    ).toEqual(base.createdAt);
    expect(campaignAt({ ...base, status: CampaignStatus.CANCELLED, startedAt: null })).toEqual(
      base.scheduledAt,
    );
    expect(campaignAt({ ...base, status: CampaignStatus.SENDING })).toEqual(base.startedAt);
    expect(campaignAt({ ...base, status: CampaignStatus.DRAFT })).toEqual(base.createdAt);
  });

  it("orders each group as the page reads it", () => {
    const c = (id: string, status: CampaignStatus, iso: string, stopped?: string) => ({
      id,
      status,
      at: at(iso),
      stoppedAt: stopped ? at(stopped) : null,
    });
    const going = [
      c("later", CampaignStatus.SCHEDULED, "2026-12-17T08:00:00Z"),
      c("sooner", CampaignStatus.SCHEDULED, "2026-12-16T08:00:00Z"),
      c("sending", CampaignStatus.SENDING, "2026-12-15T06:00:00Z"),
    ];
    expect(sortForGroup(going, "GOING").map((x) => x.id)).toEqual(["sending", "sooner", "later"]);
    expect(sortForGroup(going, "WAIT").map((x) => x.id)).toEqual(["sending", "sooner", "later"]);
    expect(sortForGroup(going, "SENT").map((x) => x.id)).toEqual(["later", "sooner", "sending"]);
    const stopped = [
      c("old", CampaignStatus.CANCELLED, "2026-12-20T08:00:00Z", "2026-12-01T08:00:00Z"),
      c("new", CampaignStatus.CANCELLED, "2026-12-02T08:00:00Z", "2026-12-10T08:00:00Z"),
    ];
    expect(sortForGroup(stopped, "STOPPED").map((x) => x.id)).toEqual(["new", "old"]);
  });

  it("filters by search, channel and mine", () => {
    const c = {
      name: "Year-end bundle offer",
      play: "Offer the next best product",
      createdBy: "Mutale Banda",
      createdById: "u1",
      channel: "email" as const,
    };
    const all = { q: "", channel: "all" as const, mine: false };
    expect(campaignMatches(c, all, "u2")).toBe(true);
    expect(campaignMatches(c, { ...all, q: "mutale" }, "u2")).toBe(true);
    expect(campaignMatches(c, { ...all, q: "next best" }, "u2")).toBe(true);
    expect(campaignMatches(c, { ...all, q: "fibre" }, "u2")).toBe(false);
    expect(campaignMatches(c, { ...all, channel: "sms" }, "u2")).toBe(false);
    expect(campaignMatches(c, { ...all, mine: true }, "u2")).toBe(false);
    expect(campaignMatches(c, { ...all, mine: true }, "u1")).toBe(true);
  });

  it("names plays in the organisation's words, and B2B as before", () => {
    type Noun = "lead" | "deal" | "account" | "product";
    const words =
      (table: Record<Noun, [string, string]>) =>
      (n: Noun, plural: boolean): string =>
        table[n][plural ? 1 : 0];
    const b2b = words({
      lead: ["lead", "leads"],
      deal: ["deal", "deals"],
      account: ["account", "accounts"],
      product: ["product", "products"],
    });
    const church = words({
      lead: ["visitor", "visitors"],
      deal: ["journey", "journeys"],
      account: ["household", "households"],
      product: ["ministry", "ministries"],
    });
    for (const key of [
      "new_leads",
      "lead_follow_up",
      "stalled_deals",
      "upsell",
      "renewals",
    ] as const)
      expect(playTitleIn(key, b2b)).toBe(playOf(key).title);
    expect(playTitleIn("new_leads", church)).toBe("Introduce yourself to new visitors");
    expect(playTitleIn("stalled_deals", church)).toBe("Restart stalled journeys");
    expect(playTitleIn("renewals", church)).toBe("Upcoming renewals");
    expect(playTitleIn("not_a_play", church)).toBe("not_a_play");
  });
});

describe("when the next messages go", () => {
  const rules = { quietStart: 19, quietEnd: 7, timeZone: TZ, dailyLimit: 3 };

  it("goes with the next tick when the limit has room and it is not quiet hours", () => {
    expect(nextBatch(NOW, rules, [at("2026-12-15T06:00:00Z")])).toEqual({ at: NOW, why: "soon" });
  });

  it("waits for the oldest send in the last 24 hours to turn a day old when the limit is used", () => {
    const sent = [
      at("2026-12-14T09:00:00Z"),
      at("2026-12-14T12:00:00Z"),
      at("2026-12-15T07:00:00Z"),
      at("2026-12-13T09:00:00Z"), // older than a day: does not count
    ];
    expect(nextBatch(NOW, rules, sent)).toEqual({ at: at("2026-12-15T09:00:00Z"), why: "limit" });
  });

  it("moves a place that frees up in quiet hours to the morning", () => {
    const sent = [
      at("2026-12-14T18:30:00Z"),
      at("2026-12-15T06:00:00Z"),
      at("2026-12-15T07:00:00Z"),
    ];
    // Frees at 20:30 Lusaka on the 15th, inside 19:00 to 07:00: the next go is 07:00 on the 16th.
    expect(nextBatch(at("2026-12-15T08:40:00Z"), rules, sent)).toEqual({
      at: at("2026-12-16T05:00:00Z"),
      why: "limit",
    });
  });

  it("says quiet hours when only they hold it back", () => {
    const night = at("2026-12-15T19:30:00Z"); // 21:30 Lusaka
    expect(nextBatch(night, rules, [])).toEqual({ at: at("2026-12-16T05:00:00Z"), why: "quiet" });
    expect(outsideQuietHours(NOW, rules)).toEqual(NOW);
  });

  it("puts the rules in a line, as the app enforces them", () => {
    expect(rulesLine({ quietStart: 19, quietEnd: 7, dailyLimit: 1000 })).toBe(
      "Campaigns start Monday to Friday and send 07:00 to 19:00, up to 1,000 a day",
    );
    expect(rulesLine({ quietStart: 0, quietEnd: 0, dailyLimit: 200 })).toBe(
      "Campaigns start Monday to Friday and send at any hour, up to 200 a day",
    );
  });

  it("knows when the frequency cap lets a follow-up reach them", () => {
    expect(capEndsAt(at("2026-12-10T08:00:00Z"), 3)).toEqual(at("2026-12-13T08:00:00Z"));
  });
});

describe("dates in words", () => {
  it("says today, yesterday and tomorrow, the weekday this week, else the date", () => {
    expect(whenText(at("2026-12-15T06:05:00Z"), NOW, TZ)).toBe("Today 08:05");
    expect(whenText(at("2026-12-15T06:05:00Z"), NOW, TZ, { lower: true })).toBe("today 08:05");
    expect(whenText(at("2026-12-14T12:39:00Z"), NOW, TZ)).toBe("Yesterday 14:39");
    expect(whenText(at("2026-12-16T07:00:00Z"), NOW, TZ)).toBe("Tomorrow 09:00");
    expect(whenText(at("2026-12-17T08:00:00Z"), NOW, TZ)).toBe("Thu 17 Dec, 10:00");
    expect(whenText(at("2026-12-04T12:39:00Z"), NOW, TZ)).toBe("4 Dec, 14:39");
    expect(whenText(at("2027-01-04T08:00:00Z"), NOW, TZ)).toBe("4 Jan 2027, 10:00");
  });

  it("reads in a sentence", () => {
    expect(whenIn(at("2026-12-15T06:05:00Z"), NOW, TZ)).toBe("today at 08:05");
    expect(whenIn(at("2026-12-14T06:05:00Z"), NOW, TZ)).toBe("yesterday at 08:05");
    expect(whenIn(at("2026-12-16T07:00:00Z"), NOW, TZ)).toBe("tomorrow at 09:00");
    expect(whenIn(at("2026-12-17T08:00:00Z"), NOW, TZ)).toBe("on Thu 17 Dec at 10:00");
    expect(whenIn(at("2027-01-05T08:00:00Z"), NOW, TZ)).toBe("on Tue 5 Jan 2027 at 10:00");
    expect(whenFull(at("2026-12-16T07:00:00Z"), TZ)).toBe("Wed 16 Dec 2026, 09:00");
  });

  it("uses the organisation's zone for the day", () => {
    // 23:30 UTC on the 14th is already the 15th in Lusaka.
    expect(whenText(at("2026-12-14T23:30:00Z"), NOW, TZ)).toBe("Today 01:30");
    expect(whenText(at("2026-12-14T23:30:00Z"), NOW, "UTC")).toBe("Yesterday 23:30");
  });
});

describe("the month view", () => {
  it("reads and moves months", () => {
    expect(parseMonth("2026-12")).toEqual({ year: 2026, month: 12 });
    expect(parseMonth("2026-13")).toBeNull();
    expect(parseMonth("december")).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(monthKey({ year: 2027, month: 1 })).toBe("2027-01");
    expect(monthTitle({ year: 2026, month: 12 })).toBe("December 2026");
    expect(monthOf(at("2026-11-30T23:30:00Z"), TZ)).toEqual({ year: 2026, month: 12 });
  });

  it("spans the month from midnight to midnight in the zone", () => {
    expect(monthRange({ year: 2026, month: 12 }, TZ)).toEqual({
      from: at("2026-11-30T22:00:00Z"),
      to: at("2026-12-31T22:00:00Z"),
    });
  });

  it("lays the month out in whole weeks from Monday, weekends marked", () => {
    const days = monthGrid({ year: 2026, month: 12 });
    expect(days).toHaveLength(35);
    expect(days[0]).toEqual({ key: "2026-11-30", day: 30, inMonth: false, weekend: false });
    expect(days[1]).toMatchObject({ key: "2026-12-01", inMonth: true });
    expect(days[5]).toMatchObject({ key: "2026-12-05", weekend: true });
    expect(days[34]).toMatchObject({ key: "2027-01-03", inMonth: false, weekend: true });
  });

  it("shows a sending campaign again on the day it continues, and orders each day", () => {
    const rows = [
      {
        id: "s",
        status: CampaignStatus.SENDING,
        at: at("2026-12-15T06:05:00Z"),
        next: at("2026-12-16T06:05:00Z"),
      },
      { id: "a", status: CampaignStatus.SENT, at: at("2026-12-15T05:00:00Z"), next: null },
      {
        id: "same",
        status: CampaignStatus.SENDING,
        at: at("2026-12-15T07:00:00Z"),
        next: at("2026-12-15T09:00:00Z"),
      },
    ];
    const map = placeOnDays(rows, TZ);
    expect(map.get("2026-12-15")!.map((e) => e.item.id)).toEqual(["a", "s", "same"]);
    expect(map.get("2026-12-16")).toEqual([{ item: rows[0], continues: true, at: rows[0]!.next }]);
  });

  it("opens on what needs you: waiting, then sending, then the next booked, then the latest", () => {
    const r = (id: string, status: CampaignStatus, iso: string) => ({ id, status, at: at(iso) });
    const sent = r("sent", CampaignStatus.SENT, "2026-12-04T08:00:00Z");
    const later = r("later", CampaignStatus.SCHEDULED, "2026-12-18T08:00:00Z");
    const soon = r("soon", CampaignStatus.SCHEDULED, "2026-12-16T08:00:00Z");
    const sending = r("sending", CampaignStatus.SENDING, "2026-12-15T08:00:00Z");
    const waiting = r("waiting", CampaignStatus.PENDING_APPROVAL, "2026-12-16T09:00:00Z");
    expect(defaultPick([sent, later, soon, sending, waiting])?.id).toBe("waiting");
    expect(defaultPick([sent, later, soon, sending])?.id).toBe("sending");
    expect(defaultPick([sent, later, soon])?.id).toBe("soon");
    expect(defaultPick([sent, r("older", CampaignStatus.SENT, "2026-11-04T08:00:00Z")])?.id).toBe(
      "sent",
    );
    expect(defaultPick([])).toBeNull();
  });
});
