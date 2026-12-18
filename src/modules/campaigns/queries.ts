// campaigns module - reads. Finds the people of each campaign play, through tenantDb and the
// same read filters as the rest of the app: a rep only sees campaigns over accounts and leads
// they may see. The rules of who belongs where are in AUDIENCE_RULES; the wording in service.ts.

import "server-only";

import {
  CampaignSendStatus,
  CampaignStatus,
  LeadStatus,
  Lifecycle,
  MessageDirection,
  Tier,
  type CommitteeRole,
  type Prisma,
} from "@prisma/client";

import { formatDate } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { generateNarrativeResult } from "@/lib/llm";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, opportunityReadFilter, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { BULK_MAX, CHANNEL_LABEL, type AudienceMember } from "@/modules/messages/types";
import { leadReadFilter, REVIEWED_ONLY } from "@/modules/pipeline/queries";
import { LOST_STAGE, OPEN_STAGE_FILTER, WON_STAGE } from "@/modules/pipeline/types";
import { blockedBy, dncKeysFor } from "@/modules/privacy/service";
import { isMergeField, smsSize } from "@/modules/templates/service";

import { commsSettings } from "./settings";
import type {
  AudienceDraft,
  AudienceDraftInput,
  CampaignPerson,
  CampaignRow,
  DraftInput,
  DraftResult,
  OwnDraft,
} from "./types";

import { brandForDrafts } from "@/modules/studio/queries";
import { brandKey } from "@/modules/studio/service";

import {
  acceptDraft,
  buildDraftPrompt,
  checkMessage,
  personalise,
  type DraftFacts,
  CAMPAIGN_KEYS,
  draftFallback,
  draftTask,
  draftToText,
  bestChannel,
  bucketOf,
  campaignAt,
  failureInWords,
  firstNameOf,
  heldInWords,
  nextBatch,
  parseDraft,
  SEND_BUCKETS,
  STOPPED_REASON,
  summariseSends,
  pickOwn,
  playOf,
  type AccountSignals,
  rankSuggestions,
  type CampaignChannel,
  type CampaignKey,
  type CampaignSuggestion,
  type MergeValues,
} from "./service";

const DAY = 86_400_000;
/** The windows the plays use, in days. */
export const WINDOWS = {
  followUp: 5,
  closeOutMessages: 3,
  closing: 30,
  stalled: 21,
  renewal: 60,
  quiet: 14,
  winBack: 180,
} as const;
/** An upsell needs a recommendation at least this likely. */
const UPSELL_MIN_PROBABILITY = 0.5;

export type CampaignMember = AudienceMember & {
  fields: MergeValues;
  /** The channel they answer on most, when it stands out from their history. */
  bestChannel: CampaignChannel | null;
};

type Person = {
  id: string;
  name: string;
  detail: string;
  phone: string | null;
  email: string | null;
  fields: MergeValues;
};

type Ctx = { user: RbacUser; now: Date; timeZone: string };

/** Which accounts a contact play reaches, and the per-account field it fills in. */
type AccountRule = {
  where: (ctx: Ctx) => Prisma.AccountWhereInput;
  fields?: (ctx: Ctx, accountIds: string[]) => Promise<Map<string, MergeValues>>;
};

const openDeal = (ctx: Ctx, extra: Prisma.OpportunityWhereInput = {}) => ({
  stage: OPEN_STAGE_FILTER,
  ...extra,
});

const ACCOUNT_RULES: Partial<Record<CampaignKey, AccountRule>> = {
  closing_deals: {
    where: (c) => ({
      opportunities: {
        some: openDeal(c, {
          closeDate: { gte: c.now, lte: new Date(+c.now + WINDOWS.closing * DAY) },
        }),
      },
    }),
    fields: (c, ids) =>
      dealNames(c, ids, {
        closeDate: { gte: c.now, lte: new Date(+c.now + WINDOWS.closing * DAY) },
      }),
  },
  stalled_deals: {
    where: (c) => ({
      opportunities: {
        some: openDeal(c, { lastActivityAt: { lt: new Date(+c.now - WINDOWS.stalled * DAY) } }),
      },
    }),
    fields: (c, ids) =>
      dealNames(c, ids, { lastActivityAt: { lt: new Date(+c.now - WINDOWS.stalled * DAY) } }),
  },
  renewals: {
    where: (c) => ({
      contracts: {
        some: {
          status: { in: ["ACTIVE", "SIGNED"] },
          endDate: { gte: c.now, lte: new Date(+c.now + WINDOWS.renewal * DAY) },
        },
      },
    }),
    fields: async (c, ids) => {
      const rows = await tenantDb(c.user.organisationId).contract.findMany({
        where: {
          accountId: { in: ids },
          status: { in: ["ACTIVE", "SIGNED"] },
          endDate: { gte: c.now, lte: new Date(+c.now + WINDOWS.renewal * DAY) },
        },
        orderBy: { endDate: "asc" },
        select: { accountId: true, endDate: true },
      });
      const out = new Map<string, MergeValues>();
      for (const r of rows) {
        // Contract dates are calendar dates stored as UTC midnight.
        if (!out.has(r.accountId))
          out.set(r.accountId, { renewal_date: formatDate(r.endDate, { timeZone: "UTC" }) });
      }
      return out;
    },
  },
  upsell: {
    where: () => ({
      lifecycle: { in: [Lifecycle.ACTIVE, Lifecycle.ONBOARDING] },
      recommendations: {
        some: { dismissed: false, probability: { gte: UPSELL_MIN_PROBABILITY } },
      },
    }),
    fields: async (c, ids) => {
      const db = tenantDb(c.user.organisationId);
      const recs = await db.recommendation.findMany({
        where: {
          accountId: { in: ids },
          dismissed: false,
          probability: { gte: UPSELL_MIN_PROBABILITY },
        },
        orderBy: { probability: "desc" },
        select: { accountId: true, productCode: true },
      });
      const products = await db.product.findMany({
        where: { code: { in: [...new Set(recs.map((r) => r.productCode))] } },
        select: { code: true, name: true },
      });
      const name = new Map(products.map((p) => [p.code, p.name]));
      const out = new Map<string, MergeValues>();
      for (const r of recs) {
        if (!out.has(r.accountId))
          out.set(r.accountId, { product: name.get(r.productCode) ?? r.productCode });
      }
      return out;
    },
  },
  at_risk: { where: () => ({ lifecycle: Lifecycle.AT_RISK }) },
  quiet_key_accounts: {
    where: (c) => ({
      tier: Tier.TIER1,
      lifecycle: { not: Lifecycle.CHURNED },
      events: { none: { occurredAt: { gte: new Date(+c.now - WINDOWS.quiet * DAY) } } },
    }),
  },
  win_back: {
    where: (c) => ({
      OR: [
        { lifecycle: Lifecycle.CHURNED },
        {
          opportunities: {
            some: {
              stage: LOST_STAGE,
              updatedAt: { gte: new Date(+c.now - WINDOWS.winBack * DAY) },
            },
          },
        },
      ],
    }),
  },
};

async function dealNames(
  c: Ctx,
  accountIds: string[],
  extra: Prisma.OpportunityWhereInput,
): Promise<Map<string, MergeValues>> {
  const deals = await tenantDb(c.user.organisationId).opportunity.findMany({
    where: { accountId: { in: accountIds }, stage: OPEN_STAGE_FILTER, ...extra },
    orderBy: { amount: "desc" },
    select: { accountId: true, name: true },
  });
  const out = new Map<string, MergeValues>();
  for (const d of deals) if (!out.has(d.accountId)) out.set(d.accountId, { deal_name: d.name });
  return out;
}

/** Which leads a lead play reaches. */
async function leadWhere(c: Ctx, key: CampaignKey): Promise<Prisma.LeadWhereInput | null> {
  const base: Prisma.LeadWhereInput[] = [
    await leadReadFilter(c.user),
    REVIEWED_ONLY,
    { convertedAccountId: null },
  ];
  const out = { direction: MessageDirection.OUT };
  switch (key) {
    case "new_leads":
      return {
        AND: [...base, { status: LeadStatus.NEW, messages: { none: out } }],
      };
    case "lead_follow_up":
      return {
        AND: [
          ...base,
          {
            status: LeadStatus.CONTACTED,
            messages: { none: { sentAt: { gte: new Date(+c.now - WINDOWS.followUp * DAY) } } },
          },
        ],
      };
    case "lead_close_out":
      // Filtered further below: at least three messages out and none back.
      return {
        AND: [
          ...base,
          {
            status: { in: [LeadStatus.NEW, LeadStatus.CONTACTED] },
            messages: { some: out, none: { direction: MessageDirection.IN } },
          },
        ],
      };
    default:
      return null;
  }
}

async function leadPeople(c: Ctx, key: CampaignKey, take: number): Promise<Person[]> {
  const where = await leadWhere(c, key);
  if (!where) return [];
  const rows = await tenantDb(c.user.organisationId).lead.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      contactName: true,
      company: true,
      phone: true,
      email: true,
      _count: { select: { messages: { where: { direction: MessageDirection.OUT } } } },
    },
  });
  return rows
    .filter((l) => key !== "lead_close_out" || l._count.messages >= WINDOWS.closeOutMessages)
    .map((l) => ({
      id: l.id,
      name: l.contactName,
      detail: l.company,
      phone: l.phone,
      email: l.email,
      fields: { company: l.company },
    }));
}

/**
 * The contacts of a contact play: one per account, the most influential one who has a phone or
 * an email, so an account gets one message, not one per person on file.
 */
async function contactPeople(c: Ctx, key: CampaignKey, take: number): Promise<Person[]> {
  const rule = ACCOUNT_RULES[key];
  if (!rule) return [];
  const db = tenantDb(c.user.organisationId);
  const accounts = await db.account.findMany({
    where: { AND: [accountReadFilter(c.user), rule.where(c)] },
    orderBy: { name: "asc" },
    take,
    select: {
      id: true,
      name: true,
      contacts: {
        where: { OR: [{ phone: { not: null } }, { email: { not: null } }] },
        orderBy: [{ influence: "desc" }, { firstName: "asc" }],
        take: 1,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          title: true,
          phone: true,
          email: true,
        },
      },
    },
  });
  const extra = rule.fields
    ? await rule.fields(
        c,
        accounts.map((a) => a.id),
      )
    : new Map<string, MergeValues>();
  return accounts.flatMap((a) =>
    a.contacts.map((p) => ({
      id: p.id,
      name: `${p.firstName} ${p.lastName}`.trim(),
      detail: p.title ? `${p.title} · ${a.name}` : a.name,
      phone: p.phone,
      email: p.email,
      fields: { company: a.name, ...extra.get(a.id) },
    })),
  );
}

/**
 * An account-based play's people: whoever holds the role on the buying committee of an open deal
 * at a strategic (Tier 1 or Tier 2) account the user can see, each once, with the deal's name.
 */
async function committeePeople(c: Ctx, role: CommitteeRole, take: number): Promise<Person[]> {
  const rows = await tenantDb(c.user.organisationId).committeeMember.findMany({
    where: {
      role,
      contact: { OR: [{ phone: { not: null } }, { email: { not: null } }] },
      opportunity: {
        AND: [
          opportunityReadFilter(c.user),
          { stage: OPEN_STAGE_FILTER, account: { tier: { in: [Tier.TIER1, Tier.TIER2] } } },
        ],
      },
    },
    orderBy: [{ opportunity: { amount: "desc" } }, { contact: { firstName: "asc" } }],
    take: take * 2,
    select: {
      contact: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          title: true,
          phone: true,
          email: true,
        },
      },
      opportunity: { select: { name: true, account: { select: { name: true } } } },
    },
  });
  const seen = new Set<string>();
  const out: Person[] = [];
  for (const r of rows) {
    if (seen.has(r.contact.id) || out.length >= take) continue;
    seen.add(r.contact.id);
    const p = r.contact;
    const company = r.opportunity.account.name;
    out.push({
      id: p.id,
      name: `${p.firstName} ${p.lastName}`.trim(),
      detail: p.title ? `${p.title} · ${company}` : company,
      phone: p.phone,
      email: p.email,
      fields: { company, deal_name: r.opportunity.name },
    });
  }
  return out;
}

async function peopleOf(c: Ctx, key: CampaignKey, take = BULK_MAX): Promise<Person[]> {
  const play = playOf(key);
  if (play.committeeRole) return committeePeople(c, play.committeeRole, take);
  return play.audience === "leads" ? leadPeople(c, key, take) : contactPeople(c, key, take);
}

async function ctxFor(user: RbacUser, now: Date): Promise<Ctx> {
  return { user, now, timeZone: (await getOrganisationLocale(user.organisationId)).timeZone };
}

/** The campaigns worth running now, with how many people each reaches, biggest first. */
export async function campaignSuggestions(
  user: RbacUser,
  now: Date = new Date(),
): Promise<CampaignSuggestion[]> {
  const c = await ctxFor(user, now);
  const counts = await Promise.all(
    CAMPAIGN_KEYS.map(async (k) => [k, (await peopleOf(c, k)).length] as const),
  );
  return rankSuggestions(Object.fromEntries(counts));
}

/**
 * A campaign's people for a channel, each with their personal fields and, when they cannot get
 * this channel, why not (no address, or on the do-not-contact list). Reachable people first.
 */
export async function campaignAudience(
  user: RbacUser & { name?: string | null },
  key: CampaignKey,
  channel: CampaignChannel,
  now: Date = new Date(),
): Promise<CampaignMember[]> {
  const c = await ctxFor(user, now);
  const people = await peopleOf(c, key);
  const db = tenantDb(user.organisationId);
  const keys = people.flatMap((p) => dncKeysFor(p));
  const listed = keys.length
    ? await db.doNotContact.findMany({
        where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })) },
        select: { kind: true, value: true },
      })
    : [];
  const sender = user.name?.trim() || "";
  const leads = playOf(key).audience === "leads";
  const history = people.length
    ? await db.campaignSend.findMany({
        where: {
          ...(leads
            ? { leadId: { in: people.map((p) => p.id) } }
            : { contactId: { in: people.map((p) => p.id) } }),
          sentAt: { not: null },
        },
        select: {
          leadId: true,
          contactId: true,
          repliedAt: true,
          campaign: { select: { channel: true } },
        },
      })
    : [];
  const byPerson = new Map<string, Map<CampaignChannel, { sent: number; replied: number }>>();
  for (const h of history) {
    const pid = (leads ? h.leadId : h.contactId) ?? "";
    const ch = CHANNEL_OF_TEMPLATE[h.campaign.channel];
    const m = byPerson.get(pid) ?? new Map();
    const c = m.get(ch) ?? { sent: 0, replied: 0 };
    c.sent++;
    if (h.repliedAt) c.replied++;
    m.set(ch, c);
    byPerson.set(pid, m);
  }
  const members = people.map((p): CampaignMember => {
    const address = (channel === "email" ? p.email : p.phone)?.trim() || null;
    const blocked = !address
      ? `No ${channel === "email" ? "email" : "phone"} for ${CHANNEL_LABEL[channel]}`
      : blockedBy(listed, channel === "email" ? { email: address } : { phone: address })
        ? "On the do-not-contact list"
        : null;
    return {
      id: p.id,
      name: p.name,
      detail: p.detail,
      address,
      blocked,
      bestChannel: bestChannel(
        [
          ...(byPerson.get(p.id) ?? new Map<CampaignChannel, { sent: number; replied: number }>()),
        ].map(([channel, v]) => ({ channel, ...v })),
        { email: !!p.email, phone: !!p.phone },
      ),
      fields: {
        ...p.fields,
        contact_first_name: firstNameOf(p.name),
        ...(sender ? { sender_name: sender, owner_name: sender } : {}),
      },
    };
  });
  return [...members.filter((m) => !m.blocked), ...members.filter((m) => m.blocked)];
}

/**
 * A Brutus draft on a channel, with placeholders for the personal fields: for a play, for a goal
 * of the user's own, or for one contact from their record (products held, open deal, last
 * meeting). Checked by `acceptDraft`; the play's own message, or a plain check-in, when Brutus
 * can't be used. Cached per play or goal, channel, tone and language; `regenerate` asks again.
 */
export async function draftCampaignMessage(
  user: RbacUser,
  input: DraftInput,
): Promise<DraftResult> {
  const play = input.playKey ? playOf(input.playKey) : null;
  const db = tenantDb(user.organisationId);
  const org = await db.organisation.findFirst({
    where: { id: user.organisationId },
    select: { name: true },
  });
  const record = input.contactId ? await recordLines(user, input.contactId) : [];
  const brand = await brandForDrafts(user.organisationId);
  const facts: DraftFacts = {
    play,
    channel: input.channel,
    organisation: org?.name ?? "our company",
    goal: input.goal,
    tone: input.tone,
    language: input.language,
    record,
    fields: input.fields?.filter(isMergeField) ?? null,
    brand,
  };
  const ref = [
    input.playKey ?? `goal:${input.goal.slice(0, 60)}`,
    input.contactId ?? "all",
    input.channel,
    input.tone,
    input.language,
    ...(input.fields?.length ? [input.fields.join(",")] : []),
    ...(brandKey(brand) ? [`brand-${brandKey(brand)}`] : []),
  ].join(":");
  const res = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "CAMPAIGN_DRAFT",
      refId: ref,
      prompt: buildDraftPrompt(facts),
      task: draftTask(facts),
      fallback: draftToText(draftFallback(facts), input.channel),
      accept: (reply) => acceptDraft(reply, facts),
      regenerate: input.regenerate,
    },
    { timeoutMs: DRAFT_TIMEOUT_MS },
  );
  const draft = parseDraft(res.text, input.channel);
  return {
    ...draft,
    ai: res.source !== "fallback" && !res.template,
    notes: checkMessage(draft, input.channel, smsSize),
  };
}

/** Brutus gets longer for a draft than for a page narrative: the rep is waiting on purpose. */
const DRAFT_TIMEOUT_MS = 15_000;

/**
 * The compose step's draft for everyone picked: the shared message (as draftCampaignMessage)
 * and the own messages (draftOwnMessages). The screen asks for the two separately, so the shared
 * message shows while the own ones are written.
 */
export async function draftForAudience(
  user: RbacUser,
  input: AudienceDraftInput,
  now: Date = new Date(),
): Promise<AudienceDraft> {
  const shared = await draftCampaignMessage(user, { ...input, contactId: null });
  if (!shared.ai) return { shared, own: [] };
  return { shared, own: await draftOwnMessages(user, input, now) };
}

type OwnCandidate = {
  id: string;
  name: string;
  company: string;
  signals: AccountSignals;
  record: string[];
};

/**
 * Messages Brutus writes for one person each, for those whose situation calls for it (OWN_RULES:
 * an open support case, an account at risk, or they wrote to us lately; for leads, only the
 * last). Only what Brutus wrote is returned; a fallback would be the shared message again.
 */
export async function draftOwnMessages(
  user: RbacUser,
  input: AudienceDraftInput,
  now: Date = new Date(),
): Promise<OwnDraft[]> {
  if (input.ids.length < 2) return [];
  const days = (at: number) => (at ? Math.max(0, Math.floor((+now - at) / DAY)) : null);
  const db = tenantDb(user.organisationId);
  let people: OwnCandidate[];
  if (input.audience === "leads") {
    const leads = await db.lead.findMany({
      where: { AND: [await leadReadFilter(user), { id: { in: input.ids } }] },
      select: {
        id: true,
        contactName: true,
        company: true,
        status: true,
        messages: {
          where: { direction: MessageDirection.IN },
          orderBy: { sentAt: "desc" },
          take: 1,
          select: { sentAt: true },
        },
      },
    });
    people = leads.map((l) => ({
      id: l.id,
      name: l.contactName,
      company: l.company,
      signals: {
        openCases: 0,
        urgentCases: 0,
        lifecycle: "LEAD",
        healthScore: 1,
        daysSinceReply: days(+(l.messages[0]?.sentAt ?? 0)),
      },
      record: [`Company: ${l.company}`, `Lead status: ${l.status.toLowerCase()}`],
    }));
  } else {
    const contacts = await db.contact.findMany({
      where: { id: { in: input.ids }, account: accountReadFilter(user) },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        account: {
          select: {
            name: true,
            lifecycle: true,
            healthScore: true,
            supportCases: {
              where: { status: { not: "RESOLVED" } },
              select: { severity: true },
            },
          },
        },
        events: {
          where: { type: "EMAIL_IN" },
          orderBy: { occurredAt: "desc" },
          take: 1,
          select: { occurredAt: true },
        },
        campaignSends: {
          where: { repliedAt: { not: null } },
          orderBy: { repliedAt: "desc" },
          take: 1,
          select: { repliedAt: true },
        },
      },
    });
    people = contacts.map((c) => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      company: c.account.name,
      signals: {
        openCases: c.account.supportCases.length,
        urgentCases: c.account.supportCases.filter(
          (x) => x.severity === "HIGH" || x.severity === "CRITICAL",
        ).length,
        lifecycle: c.account.lifecycle,
        healthScore: c.account.healthScore,
        daysSinceReply: days(
          Math.max(+(c.events[0]?.occurredAt ?? 0), +(c.campaignSends[0]?.repliedAt ?? 0)),
        ),
      },
      record: [],
    }));
  }

  const org = await db.organisation.findFirst({
    where: { id: user.organisationId },
    select: { name: true },
  });
  const play = input.playKey ? playOf(input.playKey) : null;
  const own = await Promise.all(
    pickOwn(people).map(async (p): Promise<OwnDraft | null> => {
      const record = input.audience === "leads" ? p.record : await recordLines(user, p.id);
      const facts: DraftFacts = {
        play,
        channel: input.channel,
        organisation: org?.name ?? "our company",
        goal: input.goal,
        tone: input.tone,
        language: input.language,
        record: [...record, ...p.own.facts],
      };
      const res = await generateNarrativeResult(
        user.organisationId,
        {
          kind: "CAMPAIGN_DRAFT",
          refId: [
            input.playKey ?? "goal",
            p.id,
            p.own.key,
            input.channel,
            input.tone,
            input.language,
          ].join(":"),
          prompt: buildDraftPrompt(facts),
          task: draftTask(facts),
          fallback: "",
          accept: (reply) => acceptDraft(reply, facts),
          regenerate: input.regenerate,
        },
        { timeoutMs: DRAFT_TIMEOUT_MS },
      );
      if (res.source === "fallback" || res.template || !res.text.trim()) return null;
      const d = parseDraft(res.text, input.channel);
      return { id: p.id, name: p.name, company: p.company, reason: p.own.reason, ...d };
    }),
  );
  return own.filter((o): o is OwnDraft => o !== null);
}

/** What one contact's record says, as fact lines a one-to-one draft may use. */
async function recordLines(user: RbacUser, contactId: string): Promise<string[]> {
  const db = tenantDb(user.organisationId);
  const c = await db.contact.findFirst({
    where: { id: contactId, account: accountReadFilter(user) },
    select: {
      title: true,
      account: {
        select: {
          name: true,
          lifecycle: true,
          subscriptions: { take: 5, select: { product: { select: { name: true } } } },
          opportunities: {
            where: { stage: OPEN_STAGE_FILTER },
            orderBy: { amount: "desc" },
            take: 1,
            select: { name: true, stage: true },
          },
          events: {
            orderBy: { occurredAt: "desc" },
            take: 1,
            select: { title: true },
          },
        },
      },
    },
  });
  if (!c) return [];
  const a = c.account;
  return [
    `Company: ${a.name}`,
    ...(c.title ? [`Their role: ${c.title}`] : []),
    `Relationship: ${a.lifecycle.toLowerCase().replace("_", " ")}`,
    ...(a.subscriptions.length
      ? [`Uses: ${a.subscriptions.map((s) => s.product.name).join(", ")}`]
      : []),
    ...(a.opportunities[0] ? [`Open deal: ${a.opportunities[0].name}`] : []),
    ...(a.events[0] ? [`Last activity: ${a.events[0].title}`] : []),
  ];
}

/** One person's message as they would get it, for the preview. */
export async function previewFor(
  user: RbacUser & { name?: string | null },
  input: {
    playKey: CampaignKey | null;
    audience: "contacts" | "leads";
    channel: CampaignChannel;
    id: string;
    subject: string;
    body: string;
  },
): Promise<{ name: string; subject: string; body: string }> {
  let fields: MergeValues = {};
  let name = "";
  if (input.playKey) {
    const m = (await campaignAudience(user, input.playKey, input.channel)).find(
      (x) => x.id === input.id,
    );
    if (m) [fields, name] = [m.fields, m.name];
  }
  if (!name) {
    const db = tenantDb(user.organisationId);
    const sender = user.name?.trim() || "";
    if (input.audience === "leads") {
      const l = await db.lead.findFirst({
        where: { AND: [await leadReadFilter(user), { id: input.id }] },
        select: { contactName: true, company: true },
      });
      if (l) {
        name = l.contactName;
        fields = { contact_first_name: firstNameOf(l.contactName), company: l.company };
      }
    } else {
      const c = await db.contact.findFirst({
        where: { id: input.id, account: accountReadFilter(user) },
        select: { firstName: true, lastName: true, account: { select: { name: true } } },
      });
      if (c) {
        name = `${c.firstName} ${c.lastName}`.trim();
        fields = { contact_first_name: c.firstName, company: c.account.name };
      }
    }
    if (sender) fields = { ...fields, sender_name: sender, owner_name: sender };
  }
  return {
    name,
    subject: personalise(input.subject, fields),
    body: personalise(input.body, fields),
  };
}

const OPEN_CAMPAIGN: CampaignStatus[] = [
  CampaignStatus.DRAFT,
  CampaignStatus.PENDING_APPROVAL,
  CampaignStatus.SCHEDULED,
  CampaignStatus.SENDING,
];
/** Finished campaigns on the list: the most recent ones; the month view reaches further back. */
const FINISHED_ON_LIST = 50;
const APPROVER_ROLES: readonly string[] = ["ADMIN", "MANAGER"];

/** Which campaigns: the list (all open ones and the latest finished), or a month for the calendar. */
export type CampaignScope = { month?: { from: Date; to: Date } };

const CAMPAIGN_SELECT = {
  id: true,
  name: true,
  playKey: true,
  channel: true,
  audience: true,
  status: true,
  sendTime: true,
  templateId: true,
  createdById: true,
  approvedById: true,
  createdAt: true,
  updatedAt: true,
  scheduledAt: true,
  sentAt: true,
  testSentAt: true,
  subject: true,
  body: true,
  variants: true,
  winner: true,
  sends: {
    select: {
      status: true,
      reason: true,
      variant: true,
      sentAt: true,
      repliedAt: true,
      optedOutAt: true,
      createdLeadId: true,
      lead: { select: { status: true, convertedOpportunityId: true } },
    },
  },
} satisfies Prisma.CampaignSelect;

/** The two versions of an A/B test as stored on the campaign, or null. */
function versionsOf(
  raw: Prisma.JsonValue | null,
): { key: string; subject: string; body: string }[] | null {
  if (!Array.isArray(raw)) return null;
  const out = raw.flatMap((v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return [];
    const o = v as Record<string, unknown>;
    return typeof o.key === "string"
      ? [{ key: o.key, subject: String(o.subject ?? ""), body: String(o.body ?? "") }]
      : [];
  });
  return out.length ? out : null;
}

/**
 * The Campaigns page: every campaign with what happened to it, counts that add up (sent,
 * delivered, replied, opted out, no reply, failed, held back, queued), reasons in words, the A/B
 * split, new or converted leads and their deals' value, who stopped it, and when a sending one's
 * next messages go. Reps see their own campaigns; managers and admins see everyone's.
 */
export async function listCampaigns(
  user: RbacUser & { id: string },
  scope: CampaignScope = {},
  now: Date = new Date(),
): Promise<CampaignRow[]> {
  const db = tenantDb(user.organisationId);
  const manager = APPROVER_ROLES.includes(user.role);
  const own: Prisma.CampaignWhereInput = manager ? {} : { createdById: user.id };
  const finished: Prisma.CampaignWhereInput = {
    ...own,
    status: { in: [CampaignStatus.SENT, CampaignStatus.CANCELLED] },
  };
  const month = scope.month;
  const [open, done] = await Promise.all([
    db.campaign.findMany({
      where: { ...own, status: { in: OPEN_CAMPAIGN } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: CAMPAIGN_SELECT,
    }),
    db.campaign.findMany({
      where: month
        ? {
            AND: [
              finished,
              {
                OR: [
                  {
                    sentAt: {
                      gte: new Date(+month.from - 7 * DAY),
                      lt: new Date(+month.to + 7 * DAY),
                    },
                  },
                  { scheduledAt: { gte: month.from, lt: month.to } },
                  { createdAt: { gte: month.from, lt: month.to } },
                  { updatedAt: { gte: month.from, lt: month.to } },
                ],
              },
            ],
          }
        : finished,
      orderBy: { updatedAt: "desc" },
      take: month ? 300 : FINISHED_ON_LIST,
      select: CAMPAIGN_SELECT,
    }),
  ]);
  const rows = [...open, ...done];
  if (!rows.length) return [];

  const stoppedIds = rows.filter((r) => r.status === CampaignStatus.CANCELLED).map((r) => r.id);
  const stops = stoppedIds.length
    ? await db.auditLog.findMany({
        where: {
          entity: "Campaign",
          entityId: { in: stoppedIds },
          action: "UPDATE",
          after: { path: ["status"], equals: CampaignStatus.CANCELLED },
        },
        orderBy: { at: "desc" },
        select: { entityId: true, actorId: true, at: true },
      })
    : [];
  const stopOf = new Map<string, { at: Date; actorId: string | null }>();
  for (const a of stops) if (!stopOf.has(a.entityId)) stopOf.set(a.entityId, a);

  const userIds = new Set<string>();
  for (const r of rows) {
    userIds.add(r.createdById);
    if (r.approvedById) userIds.add(r.approvedById);
  }
  for (const a of stopOf.values()) if (a.actorId) userIds.add(a.actorId);
  const templateIds = [...new Set(rows.map((r) => r.templateId).filter((x): x is string => !!x))];
  const createdLeadIds = [
    ...new Set(
      rows.flatMap((r) => r.sends.map((x) => x.createdLeadId)).filter((x): x is string => !!x),
    ),
  ];
  const [users, templates, createdLeads, settings] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } }),
    templateIds.length
      ? db.messageTemplate.findMany({
          where: { id: { in: templateIds } },
          select: { id: true, name: true },
        })
      : [],
    createdLeadIds.length
      ? db.lead.findMany({
          where: { id: { in: createdLeadIds } },
          select: { id: true, convertedOpportunityId: true },
        })
      : [],
    commsSettings(user.organisationId),
  ]);
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? ""]));
  const templateOf = new Map(templates.map((t) => [t.id, t.name]));
  const dealOfLead = new Map(createdLeads.map((l) => [l.id, l.convertedOpportunityId]));

  // The deals that came from each campaign: from leads its replies created, or (a lead
  // campaign) from the leads it reached that were converted. Only deals the user may see count.
  const dealsOf = new Map<string, string[]>();
  for (const r of rows) {
    const ids = r.sends.flatMap((x) => {
      const fromNew = x.createdLeadId ? dealOfLead.get(x.createdLeadId) : null;
      const converted =
        r.audience === "leads" && x.lead?.status === LeadStatus.CONVERTED
          ? x.lead.convertedOpportunityId
          : null;
      return [fromNew, converted].filter((d): d is string => !!d);
    });
    if (ids.length) dealsOf.set(r.id, ids);
  }
  const dealIds = [...new Set([...dealsOf.values()].flat())];
  const deals = dealIds.length
    ? await db.opportunity.findMany({
        where: { AND: [opportunityReadFilter(user), { id: { in: dealIds } }] },
        select: { id: true, amount: true, stage: true },
      })
    : [];
  const dealById = new Map(deals.map((d) => [d.id, d]));

  // Sending ones wait for the daily limit or quiet hours: when the next messages go.
  const sending = rows.some((r) => r.status === CampaignStatus.SENDING);
  const recent = sending
    ? (
        await db.campaignSend.findMany({
          where: { sentAt: { gte: new Date(+now - DAY), lte: now } },
          select: { sentAt: true },
        })
      ).map((x) => x.sentAt!)
    : [];
  const next = sending ? nextBatch(now, settings, recent) : null;

  return rows.map((r): CampaignRow => {
    const audience = r.audience === "leads" ? "leads" : "contacts";
    const summary = summariseSends(
      r.sends.map((x) => ({ ...x, leadStatus: x.lead?.status ?? null })),
      { variants: Array.isArray(r.variants), now },
    );
    const startedAt = r.sends.reduce<Date | null>(
      (min, x) => (x.sentAt && (!min || +x.sentAt < +min) ? x.sentAt : min),
      null,
    );
    const stop = stopOf.get(r.id);
    const stoppedAt = r.status === CampaignStatus.CANCELLED ? (stop?.at ?? r.updatedAt) : null;
    const mine = r.createdById === user.id;
    const steward = mine || manager;
    const c = summary.counts;
    const out = c.newLeads + c.converted;
    let value: CampaignRow["value"] = null;
    if (out) {
      value = { open: 0, won: 0 };
      for (const id of new Set(dealsOf.get(r.id) ?? [])) {
        const d = dealById.get(id);
        if (!d) continue;
        if (d.stage === WON_STAGE) value.won += d.amount;
        else if (d.stage !== LOST_STAGE) value.open += d.amount;
      }
    }
    const versions = versionsOf(r.variants);
    const sent = r.status === CampaignStatus.SENT;
    return {
      id: r.id,
      name: r.name,
      playKey: r.playKey,
      channel: CHANNEL_OF_TEMPLATE[r.channel],
      audience,
      status: r.status,
      sendTime: r.sendTime,
      createdById: r.createdById,
      createdBy: nameOf.get(r.createdById) ?? "",
      createdAt: r.createdAt,
      scheduledAt: r.scheduledAt,
      sentAt: r.sentAt,
      at: campaignAt({ ...r, startedAt }),
      next: r.status === CampaignStatus.SENDING ? next : null,
      approvedBy: r.approvedById ? (nameOf.get(r.approvedById) ?? "") : null,
      stoppedAt,
      stoppedBy: stop?.actorId ? (nameOf.get(stop.actorId) ?? "") : null,
      stoppedById: stop?.actorId ?? null,
      testSentAt: r.testSentAt,
      template: r.templateId ? (templateOf.get(r.templateId) ?? null) : null,
      message: { subject: r.subject ?? "", body: r.body ?? "", variants: versions },
      counts: c,
      held: summary.held,
      failed: summary.failed,
      variants: summary.variants,
      winner: r.winner,
      silent: sent && audience === "leads" ? summary.silent : 0,
      value,
      can: {
        approve: manager && r.status === CampaignStatus.PENDING_APPROVAL && !mine,
        stop:
          steward &&
          (r.status === CampaignStatus.PENDING_APPROVAL ||
            r.status === CampaignStatus.SCHEDULED ||
            r.status === CampaignStatus.SENDING),
        test:
          steward &&
          (r.status === CampaignStatus.PENDING_APPROVAL || r.status === CampaignStatus.SCHEDULED),
        followUp: steward && sent && c.noReply > 0,
        calls: mine && sent && c.noReply > 0,
        disqualify: steward && sent && audience === "leads" && summary.silent > 0,
        pickWinner: steward && sent && !!versions && !r.winner && c.reached > 0,
      },
    };
  });
}

/** Everyone a campaign picked and where they stand, for its People tab. */
export async function campaignPeople(
  user: RbacUser & { id: string },
  campaignId: string,
): Promise<CampaignPerson[]> {
  const db = tenantDb(user.organisationId);
  const manager = APPROVER_ROLES.includes(user.role);
  const c = await db.campaign.findFirst({
    where: { id: campaignId, ...(manager ? {} : { createdById: user.id }) },
    select: { id: true },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  const sends = await db.campaignSend.findMany({
    where: { campaignId: c.id },
    take: 1000,
    select: {
      id: true,
      status: true,
      reason: true,
      variant: true,
      address: true,
      sentAt: true,
      repliedAt: true,
      optedOutAt: true,
      contact: {
        select: {
          firstName: true,
          lastName: true,
          accountId: true,
          account: { select: { name: true } },
        },
      },
      lead: { select: { id: true, contactName: true, company: true } },
    },
  });
  const order = new Map(SEND_BUCKETS.map((b, i) => [b.key, i]));
  return sends
    .map((s): CampaignPerson => {
      const bucket = bucketOf(s);
      const name = s.contact
        ? `${s.contact.firstName} ${s.contact.lastName}`.trim()
        : (s.lead?.contactName ?? "");
      return {
        id: s.id,
        name: name || s.address || "Unknown",
        org: s.contact?.account.name ?? s.lead?.company ?? "",
        address: s.address,
        bucket,
        delivered: s.status === CampaignSendStatus.DELIVERED,
        variant: s.variant,
        sentAt: s.sentAt,
        repliedAt: s.repliedAt,
        optedOutAt: s.optedOutAt,
        reason:
          bucket === "FAILED"
            ? failureInWords(s.reason)
            : bucket === "HELD"
              ? s.reason === STOPPED_REASON
                ? STOPPED_REASON
                : heldInWords(s.reason)
              : null,
        href: s.contact
          ? `/accounts?open=${s.contact.accountId}&section=contacts`
          : s.lead
            ? `/leads?open=${s.lead.id}`
            : null,
      };
    })
    .sort(
      (a, b) =>
        order.get(a.bucket)! - order.get(b.bucket)! ||
        +(b.repliedAt ?? b.optedOutAt ?? 0) - +(a.repliedAt ?? a.optedOutAt ?? 0) ||
        a.name.localeCompare(b.name),
    );
}

const CHANNEL_OF_TEMPLATE = { SMS: "sms", EMAIL: "email", WHATSAPP: "whatsapp" } as const;

export type TeamStat = { name: string; campaigns: number; sent: number; replied: number };
/** One play's results; `key` lets the page name it in the organisation's words (null: own message). */
export type TemplateStat = { name: string; key: string | null; sent: number; replied: number };

/** Reply rates by person and by template over the last 90 days, for the team view. */
export async function teamStats(
  user: RbacUser,
  now: Date = new Date(),
): Promise<{ people: TeamStat[]; plays: TemplateStat[] }> {
  const db = tenantDb(user.organisationId);
  const since = new Date(+now - 90 * DAY);
  const rows = await db.campaign.findMany({
    where: { createdAt: { gte: since } },
    select: {
      createdById: true,
      playKey: true,
      name: true,
      sends: { select: { status: true, repliedAt: true } },
    },
  });
  const users = new Map(
    (
      await db.user.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name ?? "Someone"]),
  );
  const people = new Map<string, TeamStat>();
  const plays = new Map<string, TemplateStat>();
  for (const r of rows) {
    const sent = r.sends.filter((s) => s.status === "SENT" || s.status === "DELIVERED").length;
    const replied = r.sends.filter((s) => s.repliedAt).length;
    const p = people.get(r.createdById) ?? {
      name: users.get(r.createdById) ?? "Someone",
      campaigns: 0,
      sent: 0,
      replied: 0,
    };
    p.campaigns++;
    p.sent += sent;
    p.replied += replied;
    people.set(r.createdById, p);
    const label = r.playKey ? playOf(r.playKey as CampaignKey).title : "Own message";
    const t = plays.get(label) ?? { name: label, key: r.playKey ?? null, sent: 0, replied: 0 };
    t.sent += sent;
    t.replied += replied;
    plays.set(label, t);
  }
  const byRate = (a: { sent: number; replied: number }, b: { sent: number; replied: number }) =>
    b.replied / Math.max(1, b.sent) - a.replied / Math.max(1, a.sent);
  return { people: [...people.values()].sort(byRate), plays: [...plays.values()].sort(byRate) };
}

/** How many people some plays reach now, for the campaign prompts on other pages. */
export async function campaignCounts(
  user: RbacUser,
  keys: readonly CampaignKey[],
  now: Date = new Date(),
): Promise<CampaignSuggestion[]> {
  const c = await ctxFor(user, now);
  const counts = await Promise.all(
    keys.map(async (k) => [k, (await peopleOf(c, k)).length] as const),
  );
  return rankSuggestions(Object.fromEntries(counts));
}

/** How urgent each play's people are, for the daily list: higher first. A table, not ifs. */
const URGENCY: Record<CampaignKey, number> = {
  renewals: 100,
  closing_deals: 90,
  at_risk: 80,
  new_leads: 70,
  stalled_deals: 60,
  lead_follow_up: 50,
  quiet_key_accounts: 40,
  abm_economic_buyers: 35,
  abm_technical_buyers: 34,
  abm_champions: 33,
  upsell: 30,
  lead_close_out: 20,
  win_back: 10,
};

export type TodayPerson = {
  id: string;
  kind: "contact" | "lead";
  name: string;
  detail: string;
  reason: string;
  playKey: CampaignKey;
  href: string;
};

/**
 * Who to contact today: the people across the campaign plays, most urgent first (renewals, then
 * deals closing, at-risk customers, new leads...), each once, with why. Ten at most.
 */
export async function todayContacts(
  user: RbacUser,
  now: Date = new Date(),
): Promise<TodayPerson[]> {
  const c = await ctxFor(user, now);
  const keys = [...CAMPAIGN_KEYS].sort((a, b) => URGENCY[b] - URGENCY[a]);
  const seen = new Set<string>();
  const out: TodayPerson[] = [];
  for (const key of keys) {
    if (out.length >= 10) break;
    const play = playOf(key);
    for (const p of await peopleOf(c, key, 10)) {
      if (seen.has(p.id) || out.length >= 10) continue;
      seen.add(p.id);
      const why =
        key === "renewals" && p.fields.renewal_date
          ? `Contract renews ${p.fields.renewal_date}`
          : (key === "closing_deals" || key === "stalled_deals") && p.fields.deal_name
            ? `${key === "closing_deals" ? "Closing this month" : "Stalled"}: ${p.fields.deal_name}`
            : key === "upsell" && p.fields.product
              ? `Likely to take ${p.fields.product}`
              : play.title;
      out.push({
        id: p.id,
        kind: play.audience === "leads" ? "lead" : "contact",
        name: p.name,
        detail: p.detail,
        reason: why,
        playKey: key,
        href: play.audience === "leads" ? `/leads?open=${p.id}` : `/messages?c=${p.id}`,
      });
    }
  }
  return out;
}

export type DealComms = {
  /** Committee members messaged or met in the last 30 days, of all on the committee. */
  coverage: {
    reached: number;
    total: number;
    missing: { contactId: string; name: string; role: string }[];
  };
  /** Moments worth a message, from what has happened on the deal. */
  prompts: { text: string; href: string }[];
};

/**
 * Communication help on a deal: who on the buying committee has not heard from us in 30 days,
 * and prompts from signals (score dropped a grade, deal at Negotiate, no activity for 21 days,
 * closing within 30 days, a contract just signed).
 */
export async function dealComms(
  user: RbacUser,
  opportunityId: string,
  now: Date = new Date(),
): Promise<DealComms | null> {
  const db = tenantDb(user.organisationId);
  const deal = await db.opportunity.findFirst({
    where: { id: opportunityId, ...opportunityReadFilter(user) },
    select: {
      id: true,
      name: true,
      stage: true,
      closeDate: true,
      lastActivityAt: true,
      accountId: true,
      committee: {
        select: { role: true, contact: { select: { id: true, firstName: true, lastName: true } } },
      },
      scoreHistory: { orderBy: { at: "desc" }, take: 2, select: { grade: true } },
      contracts: {
        where: {
          status: { in: ["SIGNED", "ACTIVE"] },
          updatedAt: { gte: new Date(+now - 14 * DAY) },
        },
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!deal) return null;
  const ids = deal.committee.map((m) => m.contact.id);
  const touched = new Set(
    (
      await db.engagementEvent.findMany({
        where: { contactId: { in: ids }, occurredAt: { gte: new Date(+now - 30 * DAY) } },
        select: { contactId: true },
      })
    ).map((e) => e.contactId),
  );
  const missing = deal.committee
    .filter((m) => !touched.has(m.contact.id))
    .map((m) => ({
      contactId: m.contact.id,
      name: `${m.contact.firstName} ${m.contact.lastName}`.trim(),
      role: m.role,
    }));
  const RANK = { BRONZE: 0, SILVER: 1, GOLD: 2, PLATINUM: 3 } as const;
  const [latest, before] = deal.scoreHistory;
  const prompts: DealComms["prompts"] = [];
  const champion = deal.committee.find((m) => m.role === "CHAMPION")?.contact.id;
  const talkTo = champion ?? deal.committee[0]?.contact.id;
  const conversation = talkTo ? `/messages?c=${talkTo}` : "/messages?campaign=stalled_deals";
  if (latest && before && RANK[latest.grade] < RANK[before.grade])
    prompts.push({
      text: `The score dropped to ${latest.grade.toLowerCase()}: check in on what changed.`,
      href: conversation,
    });
  if (deal.stage === "NEGOTIATE")
    prompts.push({
      text: "At Negotiate: ask what they need to decide.",
      href: "/messages?campaign=closing_deals",
    });
  if (+now - +deal.lastActivityAt > 21 * DAY)
    prompts.push({
      text: "No activity for three weeks: restart the conversation.",
      href: "/messages?campaign=stalled_deals",
    });
  if (+deal.closeDate - +now < 30 * DAY && +deal.closeDate > +now)
    prompts.push({ text: "Closing within 30 days: confirm the next step.", href: conversation });
  if (deal.contracts.length)
    prompts.push({
      text: "Contract signed: send a thank-you and the onboarding plan.",
      href: conversation,
    });
  return {
    coverage: { reached: ids.length - missing.length, total: ids.length, missing },
    prompts,
  };
}

/** Start of today in Africa/Lusaka (UTC+2, no daylight saving), as a UTC instant. */
function startOfLusakaDay(now: Date): Date {
  const LUSAKA_MS = 2 * 60 * 60 * 1000;
  const local = new Date(now.getTime() + LUSAKA_MS);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - LUSAKA_MS,
  );
}

/**
 * The ids of the people on today's list who were already reached today: a contact with an
 * engagement logged since midnight Lusaka time, or a lead sent a message since then.
 */
export async function contactedToday(
  user: RbacUser,
  people: Pick<TodayPerson, "id" | "kind">[],
  now: Date = new Date(),
): Promise<Set<string>> {
  const db = tenantDb(user.organisationId);
  const since = startOfLusakaDay(now);
  const contactIds = people.filter((p) => p.kind === "contact").map((p) => p.id);
  const leadIds = people.filter((p) => p.kind === "lead").map((p) => p.id);
  const [events, messages] = await Promise.all([
    contactIds.length
      ? db.engagementEvent.findMany({
          where: { contactId: { in: contactIds }, occurredAt: { gte: since } },
          select: { contactId: true },
        })
      : [],
    leadIds.length
      ? db.leadMessage.findMany({
          where: {
            leadId: { in: leadIds },
            direction: MessageDirection.OUT,
            sentAt: { gte: since },
          },
          select: { leadId: true },
        })
      : [],
  ]);
  return new Set([
    ...events.map((e) => e.contactId).filter((id): id is string => !!id),
    ...messages.map((m) => m.leadId),
  ]);
}
