import { CampaignSendStatus, CampaignStatus, LeadStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { abVerdict, summariseSends } from "../src/modules/campaigns/service";

import {
  buildDemoCampaigns,
  type CampaignSeedContact,
  type CampaignSeedLead,
  type SeedCampaign,
} from "./seed-campaigns";

// Page review (16 Dec 2026): the demo has a campaign in each state the Campaigns page shows,
// with numbers that add up and times that follow the messaging rules.
const DAY = 86_400_000;
const THURSDAY = new Date("2026-12-17T00:00:00Z");
const NOW = new Date("2026-12-17T10:30:00Z");

const contacts: CampaignSeedContact[] = Array.from({ length: 180 }, (_, i) => ({
  id: `c${i}`,
  email: `person${i}@kafuefoods.example.zm`,
  name: `Person ${i}`,
  account: `Account ${Math.floor(i / 3)}`,
  accountId: `a${Math.floor(i / 3)}`,
}));
const leads: CampaignSeedLead[] = [
  ...Array.from({ length: 8 }, (_, i) => ({
    id: `l${i}`,
    phone: `+26097100000${i}`,
    status: i % 2 ? LeadStatus.CONTACTED : LeadStatus.NEW,
  })),
  { id: "q1", phone: "+260971000010", status: LeadStatus.QUALIFIED },
  { id: "q2", phone: "+260971000011", status: LeadStatus.QUALIFIED },
  { id: "d1", phone: "+260971000012", status: LeadStatus.DISQUALIFIED },
];

const build = (today = THURSDAY, now = NOW, people = contacts, open = leads) =>
  buildDemoCampaigns({ today, now, contacts: people, leads: open });
const plan = build();
const named = (name: string) => plan.find((c) => c.name === name)!;

function summary(c: SeedCampaign, now = NOW) {
  return summariseSends(
    c.sends.map((s) => ({
      ...s,
      createdLeadId: s.newLead ? `lead-${s.newLead.ref}` : null,
      leadStatus: s.leadId ? (leads.find((l) => l.id === s.leadId)?.status ?? null) : null,
    })),
    { variants: !!c.variants, now },
  );
}

const lusakaHour = (d: Date) => (d.getUTCHours() + 2) % 24;
const weekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

describe("demo campaigns", () => {
  it("has a campaign in each state the page shows, each name once", () => {
    expect(plan.map((c) => c.status).sort()).toEqual(
      [
        CampaignStatus.CANCELLED,
        CampaignStatus.PENDING_APPROVAL,
        CampaignStatus.SCHEDULED,
        CampaignStatus.SENDING,
        CampaignStatus.SENT,
        CampaignStatus.SENT,
      ].sort(),
    );
    expect(new Set(plan.map((c) => c.name)).size).toBe(plan.length);
  });

  it("sent an A/B test with a clear winner, replies, opt-outs, a failure and new leads", () => {
    const ab = named("Cloud price hold offer");
    const s = summary(ab);
    expect(s.counts).toMatchObject({
      total: 64,
      reached: 61,
      failed: 1,
      held: 2,
      replied: 13,
      optedOut: 2,
      newLeads: 2,
      queued: 0,
    });
    expect(s.variants).toEqual([
      { key: "A", sent: 31, replied: 10 },
      { key: "B", sent: 30, replied: 3 },
    ]);
    expect(abVerdict(s.variants![0]!, s.variants![1]!)).toMatchObject({ kind: "clear", lead: "A" });
    expect(s.failed).toEqual([["Mailbox full", 1]]);
    expect(s.held).toEqual([
      ["Already in a follow-up sequence", 1],
      ["Has an open support case", 1],
    ]);
    const made = ab.sends.flatMap((x) => (x.newLead ? [x] : []));
    expect(made.map((x) => x.newLead!.converted)).toEqual([true, false]);
    expect(made.every((x) => x.repliedAt && x.contactId)).toBe(true);
  });

  it("texted leads ten days ago, and the ones still silent can be followed up", () => {
    const sms = named("First hello to new leads");
    expect(sms).toMatchObject({ channel: "SMS", audience: "leads" });
    const s = summary(sms);
    expect(s.counts).toMatchObject({ reached: 9, failed: 1, replied: 3, optedOut: 1, noReply: 5 });
    expect(s.silent).toBe(5);
    expect(s.failed).toEqual([["Number not in service", 1]]);
    expect(sms.sends.every((x) => x.leadId && !x.contactId)).toBe(true);
  });

  it("stopped one part of the way, by a manager, after nine had it", () => {
    const stopped = named("Voice trunk renewal reminder");
    const s = summary(stopped);
    expect(s.counts).toMatchObject({ reached: 9, stopped: 15, held: 0, replied: 1 });
    expect(stopped.stop).toMatchObject({ by: "chanda@compass.zm", was: CampaignStatus.SENDING });
    const lastSent = Math.max(...stopped.sends.map((x) => +(x.sentAt ?? 0)));
    expect(+stopped.stop!.at).toBeGreaterThan(lastSent);
    expect(stopped.updatedAt).toEqual(stopped.stop!.at);
  });

  it("holds back, in the waiting campaign, people a campaign reached in the last three days", () => {
    const waiting = named("Colocation price review");
    expect(waiting.author).toBe("mutale@compass.zm");
    const s = summary(waiting);
    // The stopped campaign reached nine people on Monday; this one was written on Wednesday.
    expect(s.held).toEqual([
      ["Messaged by a campaign 2 days ago", 9],
      ["Has an open support case", 3],
    ]);
    expect(s.counts).toMatchObject({ total: 150, queued: 138 });
  });

  it("is going out now and booked for a weekday morning", () => {
    const going = summary(named("Managed security briefing invite"));
    expect(going.counts).toMatchObject({ reached: 26, held: 1, queued: 33 });
    const booked = named("Fibre speed upgrade");
    expect(booked.scheduledAt).toEqual(new Date("2026-12-21T07:00:00Z"));
    expect(summary(booked).counts).toMatchObject({ queued: 31, held: 1 });
    expect(booked.testSentAt!.getTime()).toBeLessThan(NOW.getTime());
  });

  it("starts on weekdays outside quiet hours and has nothing in the future, any day it runs", () => {
    for (let d = 0; d < 14; d++) {
      const today = new Date(Date.UTC(2026, 11, 14) + d * DAY);
      for (const hour of [6, 15]) {
        const now = new Date(+today + hour * 3_600_000);
        for (const c of build(today, now)) {
          const times = c.sends.flatMap((x) =>
            [x.sentAt, x.deliveredAt, x.repliedAt, x.optedOutAt].filter((t): t is Date => !!t),
          );
          const past = [...times, c.createdAt, c.updatedAt, c.testSentAt, c.sentAt];
          for (const t of past) if (t) expect(+t).toBeLessThanOrEqual(+now);
          const went = c.sends.flatMap((x) => (x.sentAt ? [x.sentAt] : []));
          const start = went.length ? new Date(Math.min(...went.map(Number))) : c.scheduledAt;
          if (start) {
            expect(weekend(start)).toBe(false);
            expect(lusakaHour(start)).toBeGreaterThanOrEqual(7);
            expect(lusakaHour(start)).toBeLessThan(19);
          }
          if (c.status === CampaignStatus.SCHEDULED) expect(+c.scheduledAt!).toBeGreaterThan(+now);
          const queued = c.sends.filter((x) => x.status === CampaignSendStatus.QUEUED);
          expect(queued.every((x) => !x.sentAt)).toBe(true);
          // Replies and opt-outs come after the message they answer.
          for (const x of c.sends) {
            if (x.repliedAt) expect(+x.repliedAt).toBeGreaterThan(+x.sentAt!);
            if (x.optedOutAt) expect(+x.optedOutAt).toBeGreaterThan(+x.sentAt!);
          }
        }
      }
    }
  });

  it("goes back to the last weekday morning when the seed runs before eight", () => {
    const early = build(THURSDAY, new Date("2026-12-17T06:00:00Z"));
    const going = early.find((c) => c.status === CampaignStatus.SENDING)!;
    const first = Math.min(...going.sends.flatMap((x) => (x.sentAt ? [+x.sentAt] : [])));
    expect(new Date(first)).toEqual(new Date("2026-12-16T07:00:00Z"));
  });

  it("leaves the lead campaign out without open leads, and everything out for the minimal seed", () => {
    expect(build(THURSDAY, NOW, contacts, []).map((c) => c.name)).not.toContain(
      "First hello to new leads",
    );
    expect(build(THURSDAY, NOW, contacts.slice(0, 10))).toEqual([]);
  });

  it("writes no long dashes in names or messages", () => {
    const text = JSON.stringify(plan);
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});
