/**
 * Demo campaigns for the Campaigns page (page review, 16 Dec 2026): one of each state its list
 * and calendar show. Waiting for approval, going out, booked, sent as an A/B test with replies,
 * opt-outs and new leads, a lead campaign with silent leads, and a stopped one. Pure: the seed
 * writes what this returns, keyed by name, so a rerun adds only the missing ones.
 *
 * Times follow the app's rules: a campaign starts Monday to Friday, outside the quiet hours
 * (07:00 to 19:00 in Lusaka, which is UTC+2), and nobody is messaged by two campaigns within
 * the default three days without being held back for it.
 */
import {
  CampaignSendStatus,
  CampaignStatus,
  LeadStatus,
  SendTimeMode,
  TemplateChannel,
} from "@prisma/client";

import { holdReason, STOPPED_REASON, type CampaignKey } from "../src/modules/campaigns/service";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The default messaging rule: nobody gets a second campaign within this many days. */
const CAP_DAYS = 3;

export type CampaignSeedContact = {
  id: string;
  email: string;
  name: string;
  account: string;
  accountId: string;
};
export type CampaignSeedLead = { id: string; phone: string | null; status: LeadStatus };

/** A reply that became a lead; the seed makes it, as a deal already when `converted`. */
export type SeedNewLead = {
  ref: string;
  company: string;
  contactName: string;
  accountId: string;
  converted: boolean;
  note: string;
};

export type SeedSend = {
  contactId: string | null;
  leadId: string | null;
  address: string;
  variant: string | null;
  status: CampaignSendStatus;
  reason: string | null;
  sentAt: Date | null;
  deliveredAt: Date | null;
  repliedAt: Date | null;
  optedOutAt: Date | null;
  newLead: SeedNewLead | null;
};

export type SeedCampaign = {
  name: string;
  /** Demo users by email: who wrote it, and who stopped it. */
  author: string;
  stop: { by: string; at: Date; was: CampaignStatus } | null;
  channel: TemplateChannel;
  audience: "contacts" | "leads";
  status: CampaignStatus;
  sendTime: SendTimeMode;
  scheduledAt: Date | null;
  playKey: CampaignKey | null;
  subject: string | null;
  body: string;
  variants: { key: string; subject: string; body: string }[] | null;
  testSentAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  sends: SeedSend[];
};

const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/** Campaigns start Monday to Friday: move a start off the weekend, back or forward. */
function weekday(d: Date, step: 1 | -1): Date {
  let out = d;
  while (isWeekend(out)) out = new Date(+out + step * DAY);
  return out;
}

type To = { contactId?: string; leadId?: string; address: string };

function send(to: To, s: Partial<SeedSend> = {}): SeedSend {
  return {
    contactId: to.contactId ?? null,
    leadId: to.leadId ?? null,
    address: to.address,
    variant: null,
    status: CampaignSendStatus.QUEUED,
    reason: null,
    sentAt: null,
    deliveredAt: null,
    repliedAt: null,
    optedOutAt: null,
    newLead: null,
    ...s,
  };
}

/** A message that went at `at`; most mail and SMS services confirm delivery seconds later. */
const went = (at: Date, receipt = true): Partial<SeedSend> => ({
  status: receipt ? CampaignSendStatus.DELIVERED : CampaignSendStatus.SENT,
  sentAt: at,
  deliveredAt: receipt ? new Date(+at + 20_000) : null,
});

const held = (reason: string): Partial<SeedSend> => ({
  status: CampaignSendStatus.SKIPPED,
  reason,
});

const AB_A = {
  subject: "Cloud capacity for {{company}}",
  body:
    "Hi {{contact_first_name}},\n\nMany of our customers move one workload to Cloud Compute before " +
    "their new budget year starts. If {{company}} is planning the same, anything ordered this " +
    "month keeps today's price for twelve months.\n\nWould a 20 minute call next week help?\n\n" +
    "Kind regards,\n{{sender_name}}",
};
const AB_B = {
  subject: "Keep today's cloud price for a year",
  body:
    "Hi {{contact_first_name}},\n\nA short note: Cloud Compute ordered this month keeps today's " +
    "price for twelve months.\n\nReply to this email and I will send a quote for {{company}}." +
    "\n\n{{sender_name}}",
};

export function buildDemoCampaigns(input: {
  /** The seed's today: midnight UTC. */
  today: Date;
  /** The real time, so nothing is shown as sent in the future. */
  now: Date;
  contacts: readonly CampaignSeedContact[];
  leads: readonly CampaignSeedLead[];
}): SeedCampaign[] {
  const { today, now, contacts } = input;
  // The minimal seed has too few people for campaigns worth showing.
  if (contacts.length < 64) return [];
  const at = (days: number, hour: number, min = 0) =>
    new Date(+today + days * DAY + hour * HOUR + min * MIN);
  const to = (c: CampaignSeedContact): To => ({ contactId: c.id, address: c.email });
  // When each contact was last messaged by a campaign, for the frequency rule.
  const lastMessaged = new Map<string, Date>();
  const remember = (sends: readonly SeedSend[]) => {
    for (const s of sends) {
      if (!s.contactId || !s.sentAt || s.status === CampaignSendStatus.FAILED) continue;
      const before = lastMessaged.get(s.contactId);
      if (!before || +before < +s.sentAt) lastMessaged.set(s.contactId, s.sentAt);
    }
  };
  /** Why the guardrails hold this contact back from a campaign written at `writtenAt`. */
  const holdFor = (c: CampaignSeedContact, writtenAt: Date, openCase = false) => {
    const last = lastMessaged.get(c.id);
    return holdReason(
      {
        lastCampaignAt: last && +last < +writtenAt ? last : null,
        inSequence: false,
        openCase,
        needsConsent: false,
        consent: true,
      },
      CAP_DAYS,
      writtenAt,
    );
  };
  const out: SeedCampaign[] = [];

  // 1. Sent about a week ago as an A/B test: A is clearly ahead (10 of 31 replied against 3 of
  // 30), two replies became leads, two people opted out, one mailbox was full and two people
  // were held back.
  {
    const start = weekday(at(-6, 7), -1);
    const arm = { A: 0, B: 0 };
    const replies = { A: new Set([0, 2, 4, 6, 9, 12, 15, 19, 23, 27]), B: new Set([1, 8, 17]) };
    const optOut = { A: 29, B: 25 };
    const sends = contacts.slice(0, 64).map((c, i): SeedSend => {
      if (i === 62) return send(to(c), held("Has an open support case"));
      if (i === 63) return send(to(c), held("Already in a follow-up sequence"));
      const variant = i % 2 ? "B" : "A";
      const sentAt = new Date(+start + i * 30_000);
      if (i === 13) {
        return send(to(c), {
          variant,
          status: CampaignSendStatus.FAILED,
          reason: "552 5.2.2 Mailbox full",
          sentAt,
        });
      }
      const k = arm[variant]++;
      const replied = replies[variant].has(k);
      const repliedAt = replied ? new Date(+start + (3 + ((k * 5) % 30)) * HOUR) : null;
      return send(to(c), {
        variant,
        ...went(sentAt, i % 13 !== 5),
        repliedAt,
        optedOutAt: optOut[variant] === k ? new Date(+sentAt + 26 * HOUR) : null,
        newLead:
          variant === "A" && (k === 0 || k === 4)
            ? {
                ref: `demo-campaign-reply-${k === 0 ? 1 : 2}`,
                company: c.account,
                contactName: c.name,
                accountId: c.accountId,
                converted: k === 0,
                note:
                  k === 0
                    ? "Replied to the cloud offer asking for a quote for their second site."
                    : "Replied to the cloud offer: wants to move backups first, call booked.",
              }
            : null,
      });
    });
    const done = new Date(+start + 62 * 30_000 + MIN);
    out.push({
      name: "Cloud price hold offer",
      author: "bwalya@compass.zm",
      stop: null,
      channel: TemplateChannel.EMAIL,
      audience: "contacts",
      status: CampaignStatus.SENT,
      sendTime: SendTimeMode.SCHEDULED,
      scheduledAt: start,
      playKey: "upsell",
      subject: AB_A.subject,
      body: AB_A.body,
      variants: [
        { key: "A", ...AB_A },
        { key: "B", ...AB_B },
      ],
      testSentAt: new Date(+start - 20 * HOUR),
      sentAt: done,
      createdAt: new Date(+start - 21 * HOUR),
      updatedAt: done,
      sends,
    });
    remember(sends);
  }

  // 2. A text to new leads ten days ago: three replied, one texted STOP, one number is out of
  // service, and the rest have been silent for over a week (offered for a last follow-up).
  {
    const open = input.leads.filter(
      (l) => l.phone && (l.status === LeadStatus.NEW || l.status === LeadStatus.CONTACTED),
    );
    const qualified = input.leads
      .filter((l) => l.phone && l.status === LeadStatus.QUALIFIED)
      .slice(0, 2);
    if (open.length >= 4) {
      const start = weekday(at(-10, 8), -1);
      const sends = [...qualified, ...open].map((l, i): SeedSend => {
        const sentAt = new Date(+start + i * 20_000);
        const lead: To = { leadId: l.id, address: l.phone! };
        if (l === open[open.length - 1]) {
          return send(lead, {
            status: CampaignSendStatus.FAILED,
            reason: "Invalid number",
            sentAt,
          });
        }
        return send(lead, {
          ...went(sentAt),
          repliedAt:
            i < qualified.length || l === open[0] ? new Date(+start + (2 + i * 3) * HOUR) : null,
          optedOutAt: l === open[1] ? new Date(+sentAt + 40 * MIN) : null,
        });
      });
      const done = new Date(+start + sends.length * 20_000 + MIN);
      out.push({
        name: "First hello to new leads",
        author: "mwaba@compass.zm",
        stop: null,
        channel: TemplateChannel.SMS,
        audience: "leads",
        status: CampaignStatus.SENT,
        sendTime: SendTimeMode.NOW,
        scheduledAt: null,
        playKey: "new_leads",
        subject: null,
        body:
          "Hi {{contact_first_name}}, {{sender_name}} from Luangwa Networks here. Thanks for " +
          "your interest. Could we talk this week about {{company}}? Reply STOP to opt out.",
        variants: null,
        testSentAt: null,
        sentAt: done,
        createdAt: new Date(+start - 30 * MIN),
        updatedAt: done,
        sends,
      });
    }
  }

  // 3. Stopped a few days ago by a manager, 25 minutes in: nine had it, the rest never will.
  {
    const start = weekday(at(-3, 7), -1);
    const stopAt = new Date(+start + 25 * MIN);
    const sends = contacts.slice(64, 88).map((c, i) =>
      i < 9
        ? send(to(c), {
            ...went(new Date(+start + i * 45_000)),
            repliedAt: i === 4 ? new Date(+start + 5 * HOUR) : null,
          })
        : send(to(c), held(STOPPED_REASON)),
    );
    out.push({
      name: "Voice trunk renewal reminder",
      author: "mutale@compass.zm",
      stop: { by: "chanda@compass.zm", at: stopAt, was: CampaignStatus.SENDING },
      channel: TemplateChannel.EMAIL,
      audience: "contacts",
      status: CampaignStatus.CANCELLED,
      sendTime: SendTimeMode.NOW,
      scheduledAt: null,
      playKey: "renewals",
      subject: "Your SIP trunk renewal",
      body:
        "Hi {{contact_first_name}},\n\nThe SIP trunk for {{company}} renews next month. If " +
        "your call volumes have changed, we can resize the channels before it renews.\n\n" +
        "Shall I send the options?\n\n{{sender_name}}",
      variants: null,
      testSentAt: null,
      sentAt: null,
      createdAt: new Date(+start - 20 * MIN),
      updatedAt: stopAt,
      sends,
    });
    remember(sends);
  }

  // 4. Written yesterday by a rep and waiting for a manager. The people a campaign reached in
  // the last three days are held back, as the guardrails would have done.
  {
    const written = at(-1, 14);
    const sends = contacts.slice(-150).map((c, i) => {
      const why = holdFor(c, written, i % 50 === 7);
      return send(to(c), why ? held(why) : {});
    });
    out.push({
      name: "Colocation price review",
      author: "mutale@compass.zm",
      stop: null,
      channel: TemplateChannel.EMAIL,
      audience: "contacts",
      status: CampaignStatus.PENDING_APPROVAL,
      sendTime: SendTimeMode.NOW,
      scheduledAt: null,
      playKey: "renewals",
      subject: "Colocation prices for next year",
      body:
        "Hi {{contact_first_name}},\n\nBefore {{company}} plans next year's budget: rack " +
        "prices in our Lusaka data centre stay as they are for customers who renew for two " +
        "years.\n\nCan I send you the figures for your racks?\n\n{{sender_name}}",
      variants: null,
      testSentAt: null,
      sentAt: null,
      createdAt: written,
      updatedAt: written,
      sends,
    });
  }

  // 5. Going out now: started this morning (the last weekday morning before the seed ran), 26
  // gone, the rest on the next runs.
  {
    const start = weekday(+now >= +at(0, 8) ? at(0, 7) : at(-1, 7), -1);
    const written = new Date(+start - 15 * MIN);
    const sends = contacts.slice(88, 148).map((c, i) => {
      const why = holdFor(c, written, i === 59);
      if (why) return send(to(c), held(why));
      return i < 26 ? send(to(c), went(new Date(+start + i * 40_000), i % 7 !== 3)) : send(to(c));
    });
    out.push({
      name: "Managed security briefing invite",
      author: "chanda@compass.zm",
      stop: null,
      channel: TemplateChannel.EMAIL,
      audience: "contacts",
      status: CampaignStatus.SENDING,
      sendTime: SendTimeMode.NOW,
      scheduledAt: null,
      playKey: null,
      subject: "A morning briefing on ransomware for {{company}}",
      body:
        "Hi {{contact_first_name}},\n\nOur security team is running a one hour briefing on " +
        "how ransomware reaches companies like {{company}}, and what stops it.\n\nWould you " +
        "like a seat?\n\n{{sender_name}}",
      variants: null,
      testSentAt: new Date(+written - 10 * MIN),
      sentAt: null,
      createdAt: written,
      updatedAt: start,
      sends,
    });
  }

  // 6. Booked for a weekday morning later this week, with a test sent yesterday.
  {
    const written = at(-1, 11);
    const sends = contacts.slice(148, 180).map((c, i) => {
      const why = i === 31 ? "Already in a follow-up sequence" : holdFor(c, written);
      return send(to(c), why ? held(why) : {});
    });
    out.push({
      name: "Fibre speed upgrade",
      author: "nkandu@compass.zm",
      stop: null,
      channel: TemplateChannel.EMAIL,
      audience: "contacts",
      status: CampaignStatus.SCHEDULED,
      sendTime: SendTimeMode.SCHEDULED,
      scheduledAt: weekday(at(3, 7), 1),
      playKey: "upsell",
      subject: "Double the fibre speed at {{company}}",
      body:
        "Hi {{contact_first_name}},\n\nThe fibre line at {{company}} can now run at twice its " +
        "speed on the same cable, with a short visit from our engineers.\n\nShall I book a " +
        "time to look at it together?\n\n{{sender_name}}",
      variants: null,
      testSentAt: at(-1, 12),
      sentAt: null,
      createdAt: written,
      updatedAt: written,
      sends,
    });
  }

  return out;
}
