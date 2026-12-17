// campaigns module - campaign assistance for messaging. Pure: the table of plays (what each
// campaign is for, who it goes to, a ready message per channel), personalisation of a message for
// one person, the Brutus prompt for a draft and the check on its reply. The queries find the
// people; nothing here touches the database.

import type { CommitteeRole } from "@prisma/client";

import type { DraftTask } from "@/lib/narrative-client";
import { fieldLabel, isMergeField, type MergeFieldKey } from "@/modules/templates/service";
import {
  checkFacts,
  type Accepted as FactsAccepted,
} from "@/modules/intelligence/narrative/service";

export type Accepted = FactsAccepted | { ok: false; reason: "no subject" | "unknown placeholder" };

export type CampaignChannel = "sms" | "email" | "whatsapp";

export const CAMPAIGN_GOALS = [
  "qualify",
  "follow_up",
  "disqualify",
  "win",
  "renew",
  "upsell",
  "retain",
  "relationship",
  "win_back",
] as const;
export type CampaignGoal = (typeof CAMPAIGN_GOALS)[number];

export const GOAL_LABEL: Record<CampaignGoal, string> = {
  qualify: "Qualify",
  follow_up: "Follow up",
  disqualify: "Qualify or close",
  win: "Win the deal",
  renew: "Renew",
  upsell: "Upsell",
  retain: "Retain",
  relationship: "Strengthen the relationship",
  win_back: "Win back",
};

export const CAMPAIGN_KEYS = [
  "new_leads",
  "lead_follow_up",
  "lead_close_out",
  "closing_deals",
  "stalled_deals",
  "renewals",
  "upsell",
  "at_risk",
  "quiet_key_accounts",
  "abm_economic_buyers",
  "abm_technical_buyers",
  "abm_champions",
  "win_back",
] as const;
export type CampaignKey = (typeof CAMPAIGN_KEYS)[number];

/**
 * The personal fields a campaign message may use: the template merge fields (one table for the
 * whole app, src/modules/templates/service.ts), filled in for each person when it is sent.
 */
export type MergeField = MergeFieldKey;
export type MergeValues = Partial<Record<MergeField, string>>;

/** What a field reads as when a person has no value for it, so no message shows a placeholder. */
const MERGE_DEFAULT: Record<MergeField, string> = {
  contact_first_name: "there",
  company: "your team",
  owner_name: "the team",
  sender_name: "the team",
  product: "our other services",
  deal_amount: "",
  meeting_link: "",
  deal_name: "our proposal",
  renewal_date: "soon",
};

export type CampaignMessage = { subject: string; body: string };

export type CampaignPlay = {
  key: CampaignKey;
  goal: CampaignGoal;
  title: string;
  /** Why this campaign matters, shown on its card. */
  why: string;
  audience: "contacts" | "leads";
  /** The fields this campaign's people have, beyond name, company and sender. */
  fields: readonly MergeField[];
  channel: CampaignChannel;
  /**
   * Account-based plays: the people holding this role on the buying committee of an open deal
   * at a Tier 1 or Tier 2 account, each with the message written for that role.
   */
  committeeRole?: CommitteeRole;
  /** What happens after a send, said on the card. */
  after?: string;
  messages: Record<CampaignChannel, CampaignMessage>;
};

/**
 * The plays, in the order they are offered when their audiences are the same size. A table, not
 * scattered ifs: the queries find each play's people by its key.
 */
export const CAMPAIGN_PLAYS: readonly CampaignPlay[] = [
  {
    key: "new_leads",
    goal: "qualify",
    title: "Introduce yourself to new leads",
    why: "New leads nobody has contacted yet. The first touch decides whether they stay warm.",
    audience: "leads",
    fields: [],
    channel: "sms",
    after: "Each lead messaged moves to Contacted.",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, this is {{sender_name}}. Thanks for your interest. Could we have a short call this week to see how we can help {{company}}?",
      },
      email: {
        subject: "Helping {{company}} stay connected",
        body: "Hi {{contact_first_name}},\n\nThank you for getting in touch. I would like to understand what {{company}} needs from its connectivity: how many sites, what you use today and what is not working.\n\nWould a 20 minute call this week suit you?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Hello from {{sender_name}}",
        body: "Hi {{contact_first_name}}, thanks for your interest. Could we have a short call this week to see how we can help {{company}}?",
      },
    },
  },
  {
    key: "lead_follow_up",
    goal: "follow_up",
    title: "Follow up contacted leads",
    why: "Contacted leads with no message in the last 5 days. Ask the questions that qualify them.",
    audience: "leads",
    fields: [],
    channel: "sms",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here again. To point you to the right option: how many sites does {{company}} need connected, and by when?",
      },
      email: {
        subject: "A quick question for {{company}}",
        body: "Hi {{contact_first_name}},\n\nFollowing up on my last message. Two quick questions so I can suggest the right option:\n\n1. How many sites does {{company}} need connected?\n2. When would you like the service running?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Following up",
        body: "Hi {{contact_first_name}}, following up on my last message. How many sites does {{company}} need connected, and by when?",
      },
    },
  },
  {
    key: "lead_close_out",
    goal: "disqualify",
    title: "Last check-in with silent leads",
    why: "Leads messaged three times or more with no reply. One clear last message: they answer, or you close the file.",
    audience: "leads",
    fields: [],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. I have not heard back, so I will close this for now. Reply YES if {{company}} would still like to talk.",
      },
      email: {
        subject: "Should I close this?",
        body: "Hi {{contact_first_name}},\n\nI have tried to reach you a few times and have not heard back, so I will assume the timing is not right for {{company}} and close this for now.\n\nIf you would still like to talk, just reply to this email.\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Should I close this?",
        body: "Hi {{contact_first_name}}, I have not heard back, so I will close this for now. Reply here if {{company}} would still like to talk.",
      },
    },
  },
  {
    key: "closing_deals",
    goal: "win",
    title: "Push deals closing this month",
    why: "Deals at Propose or Negotiate with a close date in the next 30 days. Keep the decision moving.",
    audience: "contacts",
    fields: ["deal_name"],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Is there anything you need from us to move {{deal_name}} forward this month?",
      },
      email: {
        subject: "Next steps on {{deal_name}}",
        body: "Hi {{contact_first_name}},\n\nI wanted to check where {{company}} is with {{deal_name}}. Is there anything you need from us, a revised quote, a technical call or references, to help you decide?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Next steps on {{deal_name}}",
        body: "Hi {{contact_first_name}}, is there anything you need from us to move {{deal_name}} forward this month?",
      },
    },
  },
  {
    key: "stalled_deals",
    goal: "win",
    title: "Restart stalled deals",
    why: "Open deals with no activity for 21 days. A short, useful message brings them back.",
    audience: "contacts",
    fields: ["deal_name"],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Checking in on {{deal_name}}. Is it still a priority for {{company}}?",
      },
      email: {
        subject: "Checking in on {{deal_name}}",
        body: "Hi {{contact_first_name}},\n\nIt has been a few weeks since we last spoke about {{deal_name}}. Is it still a priority for {{company}}? If something has changed, I am happy to adjust the proposal.\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Checking in",
        body: "Hi {{contact_first_name}}, checking in on {{deal_name}}. Is it still a priority for {{company}}?",
      },
    },
  },
  {
    key: "renewals",
    goal: "renew",
    title: "Upcoming renewals",
    why: "Contracts ending in the next 60 days. Start the renewal before the notice period runs out.",
    audience: "contacts",
    fields: ["renewal_date"],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. {{company}}'s contract with us is up for renewal on {{renewal_date}}. Can we set up a short review?",
      },
      email: {
        subject: "Your contract renews on {{renewal_date}}",
        body: "Hi {{contact_first_name}},\n\n{{company}}'s contract with us is up for renewal on {{renewal_date}}. Before then I would like to review how the service has worked for you and whether anything should change.\n\nCould we find 30 minutes in the next two weeks?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Renewal on {{renewal_date}}",
        body: "Hi {{contact_first_name}}, {{company}}'s contract is up for renewal on {{renewal_date}}. Can we set up a short review before then?",
      },
    },
  },
  {
    key: "upsell",
    goal: "upsell",
    title: "Offer the next best product",
    why: "Active customers the recommendation rules say are likely to take another product.",
    audience: "contacts",
    fields: ["product"],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Teams like {{company}} often add {{product}}. Could I share how it would work for you?",
      },
      email: {
        subject: "{{product}} for {{company}}",
        body: "Hi {{contact_first_name}},\n\nThank you for working with us. Looking at how {{company}} uses our services, I think {{product}} could help you too.\n\nWould you be open to a short call so I can show you how it would work?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "An idea for {{company}}",
        body: "Hi {{contact_first_name}}, I think {{product}} could help {{company}}. Could I share how it would work for you?",
      },
    },
  },
  {
    key: "at_risk",
    goal: "retain",
    title: "Check in with at-risk customers",
    why: "Accounts marked at risk. Hear the problem from them before they leave.",
    audience: "contacts",
    fields: [],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. I want to make sure {{company}} is getting what it needs from us. Could we talk this week?",
      },
      email: {
        subject: "How are things at {{company}}?",
        body: "Hi {{contact_first_name}},\n\nI want to make sure {{company}} is getting what it needs from us. If anything has not been working, I would like to hear it and put it right.\n\nCould we talk this week?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Checking in",
        body: "Hi {{contact_first_name}}, I want to make sure {{company}} is getting what it needs from us. Could we talk this week?",
      },
    },
  },
  {
    key: "quiet_key_accounts",
    goal: "relationship",
    title: "Stay close to key accounts",
    why: "Tier 1 accounts with no contact in 14 days. Regular, useful contact keeps the relationship strong.",
    audience: "contacts",
    fields: [],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Just checking in. Is there anything coming up at {{company}} we can help plan for?",
      },
      email: {
        subject: "Planning ahead with {{company}}",
        body: "Hi {{contact_first_name}},\n\nI wanted to check in. Is there anything coming up at {{company}}, new sites, more staff or new systems, that we can help you plan for?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Checking in",
        body: "Hi {{contact_first_name}}, just checking in. Is there anything coming up at {{company}} we can help plan for?",
      },
    },
  },
  {
    key: "abm_economic_buyers",
    goal: "win",
    title: "Make the business case to economic buyers",
    why: "Economic buyers on open deals at Tier 1 and Tier 2 accounts. They sign off on value and risk, not features.",
    audience: "contacts",
    fields: ["deal_name"],
    channel: "email",
    committeeRole: "ECONOMIC_BUYER",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Could we take 20 minutes to agree the business case for {{deal_name}} and when you plan to decide?",
      },
      email: {
        subject: "The business case for {{deal_name}}",
        body: "Hi {{contact_first_name}},\n\nI want to make sure the case for {{deal_name}} is clear for {{company}}: what it is worth to the business, what it costs over the contract, and what waiting would cost.\n\nCould we take 20 minutes to go through it and agree how the decision gets signed off?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "The business case for {{deal_name}}",
        body: "Hi {{contact_first_name}}, could we take 20 minutes to agree the business case for {{deal_name}} and how it gets signed off?",
      },
    },
  },
  {
    key: "abm_technical_buyers",
    goal: "win",
    title: "Answer the technical questions",
    why: "Technical buyers on open deals at Tier 1 and Tier 2 accounts. They need to know it works with what they run.",
    audience: "contacts",
    fields: ["deal_name"],
    channel: "email",
    committeeRole: "TECHNICAL_BUYER",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Would a technical session on {{deal_name}} with your team help? Happy to bring the specs.",
      },
      email: {
        subject: "A technical session on {{deal_name}}",
        body: "Hi {{contact_first_name}},\n\nBefore {{company}} decides on {{deal_name}}, I want your team to be confident it fits your setup: capacity, uptime, support and what changes during the switch.\n\nWould a technical session with your team, or a visit to a site where it runs, be useful?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "A technical session",
        body: "Hi {{contact_first_name}}, would a technical session on {{deal_name}} with your team help? Happy to bring the specs.",
      },
    },
  },
  {
    key: "abm_champions",
    goal: "win",
    title: "Equip your champions",
    why: "Champions on open deals at Tier 1 and Tier 2 accounts. Give them what they need to sell it inside.",
    audience: "contacts",
    fields: ["deal_name"],
    channel: "email",
    committeeRole: "CHAMPION",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. Can I send you a one-page summary of {{deal_name}} to share with your colleagues?",
      },
      email: {
        subject: "Helping you make the case for {{deal_name}}",
        body: "Hi {{contact_first_name}},\n\nThank you for backing {{deal_name}} at {{company}}. I would like to make it easy for you to bring your colleagues along.\n\nCan I send you a one-page summary to share, and could you introduce me to the people who will sign it off?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "Making the case",
        body: "Hi {{contact_first_name}}, can I send you a one-page summary of {{deal_name}} to share with your colleagues?",
      },
    },
  },
  {
    key: "win_back",
    goal: "win_back",
    title: "Win back lost customers",
    why: "Churned accounts, and accounts that lost a deal in the last 180 days.",
    audience: "contacts",
    fields: [],
    channel: "email",
    messages: {
      sms: {
        subject: "",
        body: "Hi {{contact_first_name}}, {{sender_name}} here. A lot has improved since we last worked with {{company}}. Would you be open to a short catch-up?",
      },
      email: {
        subject: "It has been a while, {{contact_first_name}}",
        body: "Hi {{contact_first_name}},\n\nIt has been a while since we last worked together. We have improved a lot since then, and I would like to hear what {{company}} needs today.\n\nWould you be open to a short catch-up?\n\nKind regards,\n{{sender_name}}",
      },
      whatsapp: {
        subject: "It has been a while",
        body: "Hi {{contact_first_name}}, a lot has improved since we last worked with {{company}}. Would you be open to a short catch-up?",
      },
    },
  },
];

export function playOf(key: CampaignKey): CampaignPlay {
  const play = CAMPAIGN_PLAYS.find((p) => p.key === key);
  if (!play) throw new Error(`Unknown campaign: ${key}`);
  return play;
}

/** The fields a play's message may use. */
export function fieldsOf(play: CampaignPlay | null): MergeField[] {
  return [
    "contact_first_name",
    "company",
    "sender_name",
    "owner_name",
    "meeting_link",
    ...(play?.fields ?? []),
  ];
}

export type CampaignSuggestion = {
  key: CampaignKey;
  goal: CampaignGoal;
  title: string;
  why: string;
  audience: "contacts" | "leads";
  channel: CampaignChannel;
  after: string | null;
  count: number;
};

/** Plays with people in them, biggest first; equal sizes keep the table order. Empty ones drop. */
export function rankSuggestions(
  counts: Partial<Record<CampaignKey, number>>,
): CampaignSuggestion[] {
  return CAMPAIGN_PLAYS.map((p, order) => ({ p, order, count: counts[p.key] ?? 0 }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .map(({ p, count }) => ({
      key: p.key,
      goal: p.goal,
      title: p.title,
      why: p.why,
      audience: p.audience,
      channel: p.channel,
      after: p.after ?? null,
      count,
    }));
}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** The placeholders a text uses. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
}

/** Fills in the fields for one person; a missing value reads as a neutral word, never "{x}". */
export function personalise(text: string, values: MergeValues): string {
  return text.replace(PLACEHOLDER, (whole, key: string) => {
    if (!isMergeField(key)) return whole;
    return values[key]?.trim() || MERGE_DEFAULT[key];
  });
}

/** The first word of a name, for {{contact_first_name}}. */
export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

// ---- Draft with Brutus ----

export type DraftFacts = {
  /** The play, or null for a message written to a goal of the user's own. */
  play: CampaignPlay | null;
  channel: CampaignChannel;
  organisation: string;
  /** What the user wants the message to do, when there is no play. */
  goal?: string;
  tone?: "friendly" | "formal" | "short";
  language?: "en" | "bem" | "nya";
  /** One person's record, for a one-to-one draft: "Label: value" lines only. */
  record?: readonly string[];
  /**
   * The only placeholders the message may use, when the caller knows some would be blank for
   * the people it goes to (a form's follow-up). Unset: the play's fields.
   */
  fields?: readonly MergeField[] | null;
  /** The organisation's brand kit (Content studio): facts the draft may use, and what to avoid. */
  brand?: { facts: readonly string[]; avoid: readonly string[] };
};

/** The placeholders a draft may use: the caller's own list, else the play's. */
export function draftFields(f: Pick<DraftFacts, "play" | "fields">): readonly MergeField[] {
  return f.fields?.length ? f.fields : fieldsOf(f.play);
}

const TONE_HINT = {
  friendly: "Warm and friendly.",
  formal: "Formal and polite, for a senior reader.",
  short: "As short as it can be while still clear.",
} as const;
const LANGUAGE_HINT = {
  en: "Write in English.",
  bem: "Write in Bemba (iciBemba), simple everyday words. Keep the placeholders in English exactly as given.",
  nya: "Write in Nyanja (Chinyanja), simple everyday words. Keep the placeholders in English exactly as given.",
} as const;

export const DRAFT_LIMITS: Record<CampaignChannel, { maxChars: number; maxSentences: number }> = {
  sms: { maxChars: 160, maxSentences: 3 },
  whatsapp: { maxChars: 600, maxSentences: 6 },
  email: { maxChars: 1200, maxSentences: 12 },
};

export function draftFactLines(f: DraftFacts): string[] {
  return [
    `Sender organisation: ${f.organisation}`,
    ...(f.play
      ? [
          `Campaign goal: ${GOAL_LABEL[f.play.goal]}`,
          `Campaign: ${f.play.title}`,
          `Who it goes to: ${f.play.why}`,
        ]
      : [`Goal: ${f.goal?.trim() || "A useful check-in with a customer"}`]),
    `Channel: ${f.channel}`,
    ...(f.record ?? []),
    ...(f.brand?.facts ?? []),
  ];
}

export function buildDraftPrompt(f: DraftFacts): string {
  const fields = draftFields(f)
    .map((k) => `{{${k}}} (${fieldLabel(k)})`)
    .join(", ");
  const shape =
    f.channel === "email"
      ? "Write an email. First line: 'Subject: ' and the subject. Then a blank line and the body, with a greeting and a sign-off from {{sender_name}}."
      : f.channel === "whatsapp"
        ? "Write a WhatsApp message. First line: 'Title: ' and a short title. Then a blank line and the message, under 600 characters."
        : "Write one SMS under 150 characters, signed by {{sender_name}} in the text.";
  return [
    "Write a sales message for a connectivity and data-centre provider in Zambia, sent to many people at once and personalised for each.",
    shape,
    `Use these placeholders, in double braces exactly as written, where they fit: ${fields}. Use no other placeholder.`,
    `${TONE_HINT[f.tone ?? "friendly"]} One clear question or call to action. When {{meeting_link}} is allowed and the call to action is to book, register or find out more, put {{meeting_link}} straight after it. Do not invent any number, price, date, discount or product name. Do not use quotation marks or long dashes.`,
    LANGUAGE_HINT[f.language ?? "en"],
    ...(f.brand?.facts.length || f.brand?.avoid.length
      ? [
          "Write in the voice of the brand kit below, and use its products and wording where they fit.",
          ...f.brand.avoid,
        ]
      : []),
    ...(f.record?.length
      ? ["It goes to one person: use what their record says where it helps."]
      : []),
    "",
    ...draftFactLines(f),
  ].join("\n");
}

export function draftTask(f: DraftFacts): DraftTask {
  return { kind: "draft", instructions: buildDraftPrompt(f) };
}

/** The play's own message, as the fallback when Brutus can't be used. */
export function draftFallback(f: Pick<DraftFacts, "play" | "channel" | "fields">): CampaignMessage {
  if (f.play && !f.fields?.length) return f.play.messages[f.channel];
  const allowed = new Set<string>(draftFields(f));
  const hi = allowed.has("contact_first_name") ? "Hi {{contact_first_name}}" : "Hi there";
  const at = allowed.has("company");
  const body =
    f.channel === "email"
      ? at
        ? `${hi},\n\nI wanted to check in and see how things are going at {{company}}. Is there anything we can help with?\n\nKind regards,\n{{sender_name}}`
        : `${hi},\n\nI wanted to check in and see how things are going. Is there anything we can help with?\n\nKind regards,\n{{sender_name}}`
      : at
        ? `${hi}, {{sender_name}} here. Checking in: is there anything we can help {{company}} with?`
        : `${hi}, {{sender_name}} here. Checking in: is there anything we can help you with?`;
  return { subject: f.channel === "sms" ? "" : "Checking in", body };
}

/** A draft as stored text: the subject line first when the channel has one. */
export function draftToText(m: CampaignMessage, channel: CampaignChannel): string {
  if (channel === "sms") return m.body;
  return `${channel === "email" ? "Subject" : "Title"}: ${m.subject}\n\n${m.body}`;
}

/** Reads a stored or replied draft back into subject and body. */
export function parseDraft(text: string, channel: CampaignChannel): CampaignMessage {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (channel === "sms") return { subject: "", body: clean };
  const m = clean.match(/^(?:subject|title)\s*:\s*(.+)\n+([\s\S]+)$/i);
  return m ? { subject: m[1]!.trim(), body: m[2]!.trim() } : { subject: "", body: clean };
}

/**
 * The check on a Brutus draft: a subject where the channel needs one, only this play's
 * placeholders, within the channel's length, and the shared facts check (no number, currency or
 * product the facts do not have). Returns the draft as stored text.
 */
export function acceptDraft(reply: string, f: DraftFacts): Accepted {
  const draft = parseDraft(
    (reply ?? "").replace(/[–—]/g, ", ").replace(/^["“]+|["”]+$/g, ""),
    f.channel,
  );
  if (f.channel !== "sms" && !draft.subject) return { ok: false, reason: "no subject" };
  const allowed = new Set<string>(draftFields(f));
  const used = placeholdersIn(`${draft.subject} ${draft.body}`);
  if (used.some((p) => !allowed.has(p))) return { ok: false, reason: "unknown placeholder" };
  if (draft.body.length > DRAFT_LIMITS[f.channel].maxChars)
    return { ok: false, reason: "too long" };
  // The facts check reads the text with its placeholders taken out, so "{{contact_first_name}}" is no word.
  const flat = `${draft.subject ? `${draft.subject}. ` : ""}${draft.body}`.replace(
    PLACEHOLDER,
    "x",
  );
  const checked = checkFacts(flat, {
    texts: draftFactLines(f),
    numbers: [],
    ownProducts: [],
    catalogue: [],
    limits: { maxChars: 4000, maxSentences: DRAFT_LIMITS[f.channel].maxSentences + 2 },
  });
  if (!checked.ok && checked.reason !== "unfinished") return checked;
  return { ok: true, text: draftToText(draft, f.channel) };
}

// ---- Own messages: who Brutus writes to one by one ----

/** What the compose step knows about one contact's account when it decides on an own message. */
export type AccountSignals = {
  openCases: number;
  /** Open cases marked high or critical. */
  urgentCases: number;
  lifecycle: string;
  healthScore: number;
  /** Days since they last wrote to us, or null when they never have. */
  daysSinceReply: number | null;
};

export type OwnReason = { key: OwnSignalKey; reason: string; facts: string[] };
export type OwnSignalKey = "support" | "at_risk" | "in_conversation";

/** Below this health an account counts as at risk even when its lifecycle says otherwise. */
export const AT_RISK_HEALTH = 0.5;
/** A reply this recent means they are mid-conversation: a mass message would read oddly. */
export const RECENT_REPLY_DAYS = 14;
/** The most people one send writes to one by one (cost and review time). */
export const OWN_MAX = 10;

/**
 * The reasons a person should get a message of their own instead of the shared one, in the order
 * they matter. A table, so a new reason is one row. Each row's facts are what Brutus may use.
 */
export const OWN_RULES: readonly {
  key: OwnSignalKey;
  test: (s: AccountSignals) => boolean;
  reason: (s: AccountSignals) => string;
  facts: (s: AccountSignals) => string[];
}[] = [
  {
    key: "support",
    test: (s) => s.openCases > 0,
    reason: (s) =>
      `${s.openCases} open support ${s.openCases === 1 ? "case" : "cases"}${
        s.urgentCases ? `, ${s.urgentCases} urgent` : ""
      }, so it acknowledges the problem first.`,
    facts: (s) => [
      `Open support cases: ${s.openCases}`,
      ...(s.urgentCases ? [`Urgent support cases: ${s.urgentCases}`] : []),
      "Acknowledge the open support problem before anything else and do not sound like a mass message.",
    ],
  },
  {
    key: "at_risk",
    test: (s) => s.lifecycle === "AT_RISK" || s.healthScore < AT_RISK_HEALTH,
    reason: () => "The account is at risk, so it is more personal and asks what would help.",
    facts: () => [
      "Relationship: at risk of leaving",
      "Be personal and ask what would make the service better for them.",
    ],
  },
  {
    key: "in_conversation",
    test: (s) => s.daysSinceReply !== null && s.daysSinceReply <= RECENT_REPLY_DAYS,
    reason: (s) =>
      `They wrote to us ${s.daysSinceReply === 0 ? "today" : `${s.daysSinceReply} days ago`}, so it follows on from that.`,
    facts: () => [
      "They wrote to us recently: follow on naturally, as part of an ongoing conversation.",
    ],
  },
];

/** The first rule that applies, or null when the shared message suits them. */
export function ownReason(s: AccountSignals): OwnReason | null {
  const rule = OWN_RULES.find((r) => r.test(s));
  return rule ? { key: rule.key, reason: rule.reason(s), facts: rule.facts(s) } : null;
}

/**
 * Who gets an own message: those with a reason, most pressing rule first, at most OWN_MAX.
 * Everyone else gets the shared message.
 */
export function pickOwn<T extends { id: string; signals: AccountSignals }>(
  people: readonly T[],
  max = OWN_MAX,
): (T & { own: OwnReason })[] {
  const order = new Map(OWN_RULES.map((r, i) => [r.key, i]));
  return people
    .map((p) => ({ ...p, own: ownReason(p.signals) }))
    .filter((p): p is T & { own: OwnReason } => p.own !== null)
    .sort((a, b) => order.get(a.own.key)! - order.get(b.own.key)!)
    .slice(0, max);
}

// ---- Guardrails and timing ----

export type CommsSettings = {
  quietStart: number;
  quietEnd: number;
  dailyLimit: number;
  capDays: number;
  approvalOver: number;
  timeZone: string;
};

/** The hour (0-23) and weekday (0 Sunday) of an instant in a time zone. */
export function localClock(at: Date, timeZone: string): { hour: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  return { hour, weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd) };
}

/** True inside the quiet hours; a window that crosses midnight (19 to 7) is handled. */
export function inQuietHours(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/**
 * The first whole hour at or after `from` that is outside the quiet hours and on a working day
 * (Monday to Friday), in the organisation's zone. Steps an hour at a time, at most two weeks.
 */
export function nextSendSlot(
  from: Date,
  s: Pick<CommsSettings, "quietStart" | "quietEnd" | "timeZone">,
  opts: { hour?: number } = {},
): Date {
  const HOUR = 3_600_000;
  const ok = (d: Date) => {
    const c = localClock(d, s.timeZone);
    if (c.weekday === 0 || c.weekday === 6) return false;
    if (opts.hour !== undefined) return c.hour === opts.hour;
    return !inQuietHours(c.hour, s.quietStart, s.quietEnd);
  };
  if (opts.hour === undefined && ok(from)) return from;
  let t = new Date(Math.ceil(+from / HOUR) * HOUR);
  for (let i = 0; i < 24 * 14; i++, t = new Date(+t + HOUR)) if (ok(t)) return t;
  return from;
}

export type SendTimeCell = { weekday: number; hour: number; sent: number; replied: number };

/** The hour people answer most, from at least 20 sends in all; 10:00 when there is too little. */
export function bestHour(stats: readonly SendTimeCell[], fallback = 10): number {
  const byHour = new Map<number, { sent: number; replied: number }>();
  for (const s of stats) {
    const h = byHour.get(s.hour) ?? { sent: 0, replied: 0 };
    h.sent += s.sent;
    h.replied += s.replied;
    byHour.set(s.hour, h);
  }
  const total = [...byHour.values()].reduce((n, h) => n + h.sent, 0);
  if (total < 20) return fallback;
  let best = fallback;
  let rate = -1;
  for (const [hour, h] of [...byHour.entries()].sort((a, b) => a[0] - b[0])) {
    if (h.sent < 3) continue;
    const r = h.replied / h.sent;
    if (r > rate) [best, rate] = [hour, r];
  }
  return best;
}

/** A stable A or B for a person, from the campaign's seed: the same split every time. */
export function variantFor(seed: string, id: string): "A" | "B" {
  let h = 2166136261;
  for (const ch of `${seed}:${id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 2 === 0 ? "A" : "B";
}

export type HoldFacts = {
  /** The last time a campaign messaged this person. */
  lastCampaignAt: Date | null;
  inSequence: boolean;
  openCase: boolean;
  /** A message written for them alone, which speaks to the open case, so the case is no hold. */
  ownMessage?: boolean;
  /** Marketing to a prospect or former customer needs consent; existing customers do not. */
  needsConsent: boolean;
  consent: boolean;
};

/** Why a person is held back from a campaign, or null when they can get it. */
export function holdReason(f: HoldFacts, capDays: number, now: Date): string | null {
  if (f.needsConsent && !f.consent) return "No marketing consent on the account";
  if (f.openCase && !f.ownMessage) return "Has an open support case";
  if (f.inSequence) return "Already in a follow-up sequence";
  if (f.lastCampaignAt && +now - +f.lastCampaignAt < capDays * 86_400_000) {
    const days = Math.max(1, Math.round((+now - +f.lastCampaignAt) / 86_400_000));
    return `Messaged by a campaign ${days === 1 ? "a day" : `${days} days`} ago`;
  }
  return null;
}

/** Plays that sell to people who are not customers today; these need marketing consent. */
export const CONSENT_PLAYS: ReadonlySet<CampaignKey> = new Set(["win_back"]);

// ---- Message checker ----

export type CheckNote = { level: "warn" | "info"; text: string };

const SPAMMY = ["free", "guarantee", "urgent", "act now", "winner", "100%", "click here", "cash"];

/** Notes on a message before it goes: length, missing call to action, spam-like words. */
export function checkMessage(
  m: CampaignMessage,
  channel: CampaignChannel,
  smsParts: (text: string) => { segments: number; unicode: boolean },
): CheckNote[] {
  const notes: CheckNote[] = [];
  const body = m.body.trim();
  if (!body) return notes;
  if (channel === "sms") {
    const size = smsParts(personalise(body, {}));
    if (size.segments > 1)
      notes.push({
        level: "warn",
        text: `About ${size.segments} SMS parts per person: each part is charged.`,
      });
    if (size.unicode)
      notes.push({
        level: "warn",
        text: "A special character makes this a Unicode SMS, so each part holds 70 characters.",
      });
  }
  if (!/[?]/.test(body) && !/\b(call|reply|book|meet|let me know|visit)\b/i.test(body))
    notes.push({
      level: "warn",
      text: "No question or call to action: say what you want them to do.",
    });
  const lower = `${m.subject} ${body}`.toLowerCase();
  const hits = SPAMMY.filter((w) => lower.includes(w));
  if (hits.length)
    notes.push({ level: "warn", text: `Words that read as spam: ${hits.join(", ")}.` });
  if (channel === "email" && m.subject.length > 70)
    notes.push({ level: "info", text: "Long subject: phones cut it at about 40 characters." });
  if (!placeholdersIn(`${m.subject} ${body}`).length)
    notes.push({ level: "info", text: "Not personalised: add a field such as the first name." });
  return notes;
}

/** Days with no reply after a lead campaign before its silent leads are offered for disqualifying. */
export const SILENT_AFTER_DAYS = 7;

/** A lead still open, sent to over SILENT_AFTER_DAYS ago, that never replied. */
export function isSilentLead(
  s: { sentAt: Date | null; repliedAt: Date | null; leadStatus: string | null },
  now: Date,
): boolean {
  return (
    !!s.sentAt &&
    !s.repliedAt &&
    (s.leadStatus === "NEW" || s.leadStatus === "CONTACTED") &&
    +now - +s.sentAt >= SILENT_AFTER_DAYS * 86_400_000
  );
}

export type SendTimeRow = { channel: string; sentAt: Date; repliedAt: Date | null };
export type ChannelTimeCell = SendTimeCell & { channel: string };

/** Sends and replies by channel, local weekday and hour: what `bestHour` reads. */
export function aggregateSendTimes(rows: SendTimeRow[], timeZone: string): ChannelTimeCell[] {
  const cells = new Map<string, ChannelTimeCell>();
  for (const r of rows) {
    const { weekday, hour } = localClock(r.sentAt, timeZone);
    const k = `${r.channel}|${weekday}|${hour}`;
    const c = cells.get(k) ?? { channel: r.channel, weekday, hour, sent: 0, replied: 0 };
    c.sent++;
    if (r.repliedAt) c.replied++;
    cells.set(k, c);
  }
  return [...cells.values()];
}

/** Fewest sends on a channel before a person's reply rate on it counts. */
const BEST_CHANNEL_MIN = 2;

/**
 * The channel a person answers on most, from their past campaign messages; only a channel they
 * can be reached on, and only with enough history. Null when nothing stands out.
 */
export function bestChannel(
  history: { channel: CampaignChannel; sent: number; replied: number }[],
  reach: { email: boolean; phone: boolean },
): CampaignChannel | null {
  const ok = (c: CampaignChannel) => (c === "email" ? reach.email : reach.phone);
  const ranked = history
    .filter((h) => ok(h.channel) && h.sent >= BEST_CHANNEL_MIN && h.replied > 0)
    .map((h) => ({ c: h.channel, rate: h.replied / h.sent }))
    .sort((a, b) => b.rate - a.rate);
  return ranked[0]?.c ?? null;
}

/* ---------------------------------------------------------------- dashboard briefing ---- */

/**
 * How a person on today's list is tagged on the dashboard, by the play that put them there.
 * Lime is never a status (page review): the money plays are solid ink, a risk is red.
 */
export const TODAY_TAG: Record<CampaignKey, { label: string; tone: "ink" | "danger" | "soft" }> = {
  renewals: { label: "Renewal", tone: "ink" },
  closing_deals: { label: "Closing", tone: "ink" },
  stalled_deals: { label: "Stalled", tone: "ink" },
  at_risk: { label: "At risk", tone: "danger" },
  new_leads: { label: "New lead", tone: "soft" },
  lead_follow_up: { label: "Follow up", tone: "soft" },
  lead_close_out: { label: "Close out", tone: "soft" },
  upsell: { label: "Upsell", tone: "soft" },
  quiet_key_accounts: { label: "Key account", tone: "soft" },
  abm_economic_buyers: { label: "Economic buyer", tone: "soft" },
  abm_technical_buyers: { label: "Technical buyer", tone: "soft" },
  abm_champions: { label: "Champion", tone: "soft" },
  win_back: { label: "Win back", tone: "soft" },
};

export type BriefingPerson = {
  id: string;
  detail: string;
  reason: string;
  playKey: CampaignKey;
};

export type Briefing = { headline: string; detail: string; done: number; total: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The company in a person's detail line ("Head of IT · Chambeshi Credit Union"). */
export function companyOf(detail: string): string {
  const parts = detail.split(" · ");
  return parts[parts.length - 1]!.trim();
}

/**
 * The one-sentence summary on top of the dashboard: what on today's list still needs the user,
 * renewals and closing deals first, and how many of the list were already contacted today.
 * Built from the list only, so it never states a number or a name the list does not hold.
 */
export function todayBriefing(people: BriefingPerson[], contacted: ReadonlySet<string>): Briefing {
  const total = people.length;
  const pending = people.filter((p) => !contacted.has(p.id));
  const done = total - pending.length;
  if (total === 0)
    return {
      headline: "Nobody needs a message today.",
      detail: "New names appear here as renewals, closing deals and leads come up.",
      done,
      total,
    };
  if (pending.length === 0)
    return {
      headline: "You have reached everyone on today's list.",
      detail: "Campaigns below are worth a look if you have time.",
      done,
      total,
    };

  const renewals = pending.filter((p) => p.playKey === "renewals").length;
  const closing = pending.filter((p) => p.playKey === "closing_deals").length;
  const atRisk = pending.filter((p) => p.playKey === "at_risk").length;
  const parts = [
    renewals && plural(renewals, "renewal", "renewals"),
    closing && plural(closing, "deal closing", "deals closing"),
    atRisk && plural(atRisk, "customer at risk", "customers at risk"),
  ].filter(Boolean) as string[];
  const subject =
    parts.length === 0
      ? plural(pending.length, "person is", "people are") + " worth a message"
      : (parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`) +
        (renewals + closing + atRisk === 1 ? " needs you" : " need you");
  const headline = `${subject.charAt(0).toUpperCase()}${subject.slice(1)} today.`;
  const detail = pending
    .slice(0, 2)
    .map((p) => `${companyOf(p.detail)}: ${p.reason.charAt(0).toLowerCase()}${p.reason.slice(1)}`)
    .join("; ");
  return { headline, detail: `${detail}.`, done, total };
}

/** Initials for an avatar: first letters of the first two words. */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
