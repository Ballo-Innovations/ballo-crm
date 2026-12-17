// agent module - the tools Brutus may use (E5-09, ADR-006).
//
// Each tool wraps an existing query or mutation and runs it as the signed-in user, so it goes
// through the same role check, row filter, zod parse and audit as the screen that does the same
// thing. A tool never lets a user do what they could not do themselves: the catalog sent to Brutus
// leaves out what the user's role cannot do, and the mutation checks again when it runs.
//
// Reads return a short `summary` (the template answer, built from the rules' output) plus the
// data Brutus words its reply from. Money goes out formatted ("K 1.2M"), never in ngwee.
// Writes also `describe` themselves for the confirm card and say which pages to refresh.

import "server-only";

import type { Role } from "@prisma/client";

import type { SessionUser } from "@/lib/auth-session";
import { AppError } from "@/lib/errors";
import { toMinorUnits } from "@/lib/money";
import { formatterFor } from "@/lib/organisation";
import { can, scopeFor, type Capability } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import {
  addCommitteeMember,
  removeCommitteeMember,
  saveAccountPlan,
  setPlaybookTaskDone,
  updateCommitteeMember,
} from "@/modules/abm/mutations";
import { getAbmAccount } from "@/modules/abm/queries";
import {
  createContact,
  deleteContact,
  updateAccount,
  updateContact,
} from "@/modules/accounts/mutations";
import {
  getAccountEditFields,
  getAccountOverview,
  listAccountOwnerOptions,
  listContacts,
} from "@/modules/accounts/queries";
import {
  changeUser,
  revokeApiKey,
  setMarketingConsent,
  createProduct,
  updateProduct,
} from "@/modules/cims/mutations";
import { listApiKeys, listUsers } from "@/modules/cims/queries";
import { createContract, generateContractPdf, sendContract } from "@/modules/contracts/mutations";
import {
  getContract,
  listContracts,
  listRenewals,
  listTemplates,
  prefillFor,
} from "@/modules/contracts/queries";
import { getSalesDashboard } from "@/modules/dashboards/queries";
import { logEngagementEvent } from "@/modules/engagement/mutations";
import { listEngagementEvents } from "@/modules/engagement/queries";
import { LOGGABLE_TYPES } from "@/modules/engagement/types";
import {
  callContact,
  smsContact,
  syncAccountToEspf,
  testAdapter,
} from "@/modules/integrations/mutations";
import { listIntegrationLog } from "@/modules/integrations/queries";
import { ADAPTER_NAMES } from "@/modules/integrations/types";
import {
  generatePlaybook,
  regenerateRecommendations,
  setInsightDismissed,
} from "@/modules/intelligence/mutations";
import {
  getScoreView,
  listFocus,
  listInsights,
  listRecommendations,
} from "@/modules/intelligence/queries";
import { markAllNotificationsRead, markNotificationRead } from "@/modules/notifications/mutations";
import { listNotifications } from "@/modules/notifications/queries";
import { inviteMember, resendInvite, revokeInvite } from "@/modules/organisations/mutations";
import { listInvites } from "@/modules/organisations/queries";
import {
  changeOpportunityStage,
  convertLead,
  createLead,
  createOpportunity,
  logActivity,
  updateLead,
  updateOpportunity,
} from "@/modules/pipeline/mutations";
import {
  getLead,
  getOpportunity,
  getStageLabels,
  listLeadOwnerOptions,
  listLeads,
} from "@/modules/pipeline/queries";
import {
  ACTIVITY_TYPES,
  EDITABLE_LEAD_STATUSES,
  LOST_REASONS,
  LOST_STAGE,
  WON_STAGE,
} from "@/modules/pipeline/types";
import { searchRecords } from "@/modules/search/queries";
import type { AnswerLink } from "@/modules/assistant/types";

import type { ParamSpec, ToolArgs, ToolKind, ToolSpec } from "./types";

export type ToolOutput = {
  /** One or two sentences from the rules' output: the template answer if Brutus cannot word it. */
  summary: string;
  data?: unknown;
  links?: AnswerLink[];
};

export type ToolDef = {
  name: string;
  kind: ToolKind;
  description: string;
  parameters: Record<string, ParamSpec>;
  /** What the island shows while it runs, for example "Looking up your pipeline". */
  activity: string;
  /** Offered to Brutus only when this is true for the user. The mutation checks again. */
  allowed: (user: SessionUser) => boolean;
  run: (user: SessionUser, args: ToolArgs, now: Date) => Promise<ToolOutput>;
  /** Writes: the confirm card's question. Throws when the record is not the user's to change. */
  describe?: (user: SessionUser, args: ToolArgs) => Promise<string>;
  /** Writes: the pages whose data changes. */
  revalidate?: string[];
};

// ---------- Small helpers ----------

const str = (description: string, required = false, values?: readonly string[]): ParamSpec => ({
  type: "string",
  description,
  ...(required ? { required } : {}),
  ...(values ? { enum: values } : {}),
});
const num = (description: string, required = false): ParamSpec => ({
  type: "number",
  description,
  ...(required ? { required } : {}),
});
const bool = (description: string, required = false): ParamSpec => ({
  type: "boolean",
  description,
  ...(required ? { required } : {}),
});
const list = (description: string, required = false): ParamSpec => ({
  type: "string[]",
  description,
  ...(required ? { required } : {}),
});

const text = (a: ToolArgs, key: string): string | undefined =>
  typeof a[key] === "string" ? (a[key] as string) : undefined;
const need = (a: ToolArgs, key: string): string => {
  const v = text(a, key);
  if (!v) throw new AppError("VALIDATION", `Missing ${key}.`);
  return v;
};
const number = (a: ToolArgs, key: string): number | undefined =>
  typeof a[key] === "number" ? (a[key] as number) : undefined;
const flag = (a: ToolArgs, key: string): boolean | undefined =>
  typeof a[key] === "boolean" ? (a[key] as boolean) : undefined;
const strings = (a: ToolArgs, key: string): string[] | undefined =>
  Array.isArray(a[key]) ? (a[key] as string[]) : undefined;

// Money and dates go out in the organisation's currency and time zone (E12-16): each tool that
// shows them starts with `const fmt = await formatterFor(user.organisationId)`.
/** A calendar date stored as UTC midnight (a close date): "2027-01-31", the same in every zone. */
const calendarDay = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const pct = (p: number) => `${Math.round(p * 100)}%`;
const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

const dealLink = (id: string, label: string, detail = "Open the deal"): AnswerLink => ({
  label,
  detail,
  href: `/pipeline?open=${id}`,
});
const accountLink = (id: string, label: string, detail = "Open Account 360"): AnswerLink => ({
  label,
  detail,
  href: `/accounts?open=${id}`,
});
const contractLink = (id: string, label: string): AnswerLink => ({
  label,
  detail: "Open the contract",
  href: `/contracts?open=${id}`,
});
const leadLink = (label: string): AnswerLink => ({ label, detail: "Open Leads", href: "/leads" });

const notFound = (what: string): never => {
  throw new AppError("NOT_FOUND", `That ${what} isn't available.`);
};

const canDo = (c: Capability) => (u: SessionUser) => can(u, c);
const admin = canDo("admin.manage");
const ALL: (u: SessionUser) => boolean = () => true;
const assigns = (u: SessionUser) => scopeFor(u.role, "records.edit") === "all";

async function dealName(user: SessionUser, id: string): Promise<string> {
  const o = await getOpportunity(user, id);
  if (!o) notFound("deal");
  return `${o!.account.name} - ${o!.name}`;
}
async function accountName(user: SessionUser, id: string): Promise<string> {
  const a = await getAccountEditFields(user, id);
  if (!a) notFound("account");
  return a!.name;
}
async function contactAt(user: SessionUser, contactId: string) {
  const db = tenantDb(user.organisationId);
  const c = await db.contact.findFirst({
    where: { id: contactId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      title: true,
      email: true,
      phone: true,
      influence: true,
      stance: true,
      accountId: true,
    },
  });
  // Visible only through an account the user may see.
  if (!c || !(await getAccountEditFields(user, c.accountId))) notFound("contact");
  return c!;
}
async function userName(user: SessionUser, id: string): Promise<string> {
  const db = tenantDb(user.organisationId);
  const u = await db.user.findFirst({
    where: { id, memberships: { some: { organisationId: user.organisationId } } },
    select: { name: true },
  });
  if (!u) notFound("person");
  return u!.name;
}

// Stages are each organisation's own list (E12-17), so a tool takes a stage key as text and the
// write it calls checks it against the organisation's stages (assertStageInUse). The pipeline
// summary lists the keys as `code`.
const STAGE_HINT = `the stage's key from the organisation's pipeline (the pipeline summary lists them as code), e.g. NEGOTIATE; ${WON_STAGE} is won and ${LOST_STAGE} is lost`;
/** A stage key as the model may write it ("negotiate", " Site survey ") -> "NEGOTIATE", "SITE_SURVEY". */
const stageKeyArg = (v: string | undefined): string | undefined =>
  v === undefined
    ? undefined
    : v
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, "_");
const ROLES: Role[] = ["ADMIN", "MANAGER", "REP", "MARKETING", "LEGAL", "READONLY"];
// Sectors are each organisation's own list (E12-15), so a tool takes a sector key as text and
// the write it calls checks it against the organisation's sectors (assertSectorOffered).
const SECTOR_HINT = "the sector's key from the organisation's list, e.g. BANKING";

// ---------- Read tools ----------

const READS: ToolDef[] = [
  {
    name: "search_records",
    kind: "read",
    description:
      "Find accounts, contacts, deals (opportunities) and contracts by name. Returns ids for the other tools. Use it before any tool that needs an id the context does not give.",
    parameters: { query: str("Name or words to look for", true) },
    activity: "Searching your records",
    allowed: canDo("records.view"),
    async run(user, a) {
      const rows = await searchRecords(user, need(a, "query"));
      return {
        summary: rows.length
          ? `I found ${rows.length} match${rows.length === 1 ? "" : "es"}.`
          : "Nothing you can see matches that.",
        data: {
          results: rows.map((r) => ({
            type: r.group,
            id: r.id,
            name: r.title,
            detail: r.subtitle,
          })),
        },
        links: rows.slice(0, 5).map((r) => ({ label: r.title, detail: r.subtitle, href: r.href })),
      };
    },
  },
  {
    name: "focus_list",
    kind: "read",
    description:
      "The deals to work first today, ranked by weighted value and urgency, with grade, score and why.",
    parameters: {},
    activity: "Checking your Focus List",
    allowed: canDo("records.view"),
    async run(user, _a, now) {
      const fmt = await formatterFor(user.organisationId);
      const { items } = await listFocus(user, now);
      return {
        summary: items.length
          ? `Your Focus List: ${items
              .slice(0, 5)
              .map((f) => `${f.name} (${f.account}, ${f.grade}, ${fmt.moneyCompact(f.amount)})`)
              .join("; ")}.`
          : "Your Focus List is empty: no open deals need attention.",
        data: {
          items: items.map((f) => ({
            rank: f.rank,
            dealId: f.id,
            deal: f.name,
            account: f.account,
            owner: f.owner,
            stage: f.stage,
            grade: f.grade,
            score: f.score,
            amount: fmt.moneyCompact(f.amount),
            weighted: fmt.moneyCompact(f.weightedValue),
            closeDate: calendarDay(f.closeDate),
            urgency: f.urgency,
            why: f.reason,
            nextSteps: f.nextBestActions.slice(0, 2),
          })),
        },
        links: items.slice(0, 5).map((f) => dealLink(f.id, f.name, `${f.account}, ${f.grade}`)),
      };
    },
  },
  {
    name: "explain_score",
    kind: "read",
    description:
      "Why a deal has its score and grade, what holds it down, and the actions that would raise it.",
    parameters: { dealId: str("Deal id", true) },
    activity: "Reading the deal's score",
    allowed: canDo("records.view"),
    async run(user, a, now) {
      const fmt = await formatterFor(user.organisationId);
      const id = need(a, "dealId");
      const [view, name] = await Promise.all([getScoreView(user, id, now), dealName(user, id)]);
      if (!view) notFound("deal");
      const v = view!;
      return {
        summary: `${name} scores ${v.score} (${v.grade}). ${v.gradeNote}${v.summary.worst ? ` The biggest drag is ${v.summary.worst}.` : ""}`,
        data: {
          deal: name,
          score: v.score,
          grade: v.grade,
          weighted: fmt.moneyCompact(v.weightedValue),
          stage: v.summary.stage,
          stageStartPoints: v.summary.start,
          biggestDrag: v.summary.worst,
          otherDrags: v.summary.others,
          changeSinceYesterday: v.change,
          gradeNote: v.gradeNote,
          breakdown: v.waterfallText,
          actions: v.actions.map((x) => ({ action: x.label, pointsGained: x.gain })),
        },
        links: [
          { label: name, detail: "Open the Score tab", href: `/pipeline?open=${id}&tab=score` },
        ],
      };
    },
  },
  {
    name: "pipeline_summary",
    kind: "read",
    description:
      "Open deals by stage (count, value, weighted value), the grade mix, stale deals and the leaderboard.",
    parameters: {},
    activity: "Looking up your pipeline",
    allowed: canDo("records.view"),
    async run(user, _a, now) {
      const fmt = await formatterFor(user.organisationId);
      const [d, labels] = await Promise.all([getSalesDashboard(user, now), getStageLabels(user)]);
      return {
        summary: `${d.open.count} open deals worth ${fmt.moneyCompact(d.open.total)}, ${fmt.moneyCompact(d.open.weighted)} weighted. ${d.stages.map((s) => `${labels[s.stage]}: ${s.count} (${fmt.moneyCompact(s.total)})`).join(", ")}.`,
        data: {
          open: {
            deals: d.open.count,
            value: fmt.moneyCompact(d.open.total),
            weighted: fmt.moneyCompact(d.open.weighted),
          },
          stages: d.stages.map((s) => ({
            stage: labels[s.stage],
            code: s.stage,
            deals: s.count,
            value: fmt.moneyCompact(s.total),
            weighted: fmt.moneyCompact(s.weighted),
          })),
          grades: d.grades.map((g) => ({ grade: g.grade, deals: g.count, share: pct(g.share) })),
          staleDeals: d.stale.map((s) => ({
            dealId: s.id,
            deal: s.name,
            account: s.account,
            owner: s.owner,
            daysQuiet: s.daysQuiet,
            amount: fmt.moneyCompact(s.amount),
          })),
          staleCount: d.staleCount,
          leaderboard: d.leaderboard.slice(0, 5).map((l) => ({
            rank: l.rank,
            owner: l.owner,
            won: fmt.moneyCompact(l.won),
            wonDeals: l.wonCount,
            openDeals: l.openCount,
            winRate: l.winRate === null ? null : pct(l.winRate),
          })),
        },
        links: [{ label: "Pipeline", detail: "Open the board", href: "/pipeline" }],
      };
    },
  },
  {
    name: "get_deal",
    kind: "read",
    description:
      "One deal: account, stage, amount, close date, owner, products, buying committee, contacts and recent activity.",
    parameters: { dealId: str("Deal id", true) },
    activity: "Opening the deal",
    allowed: canDo("records.view"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const [o, labels] = await Promise.all([
        getOpportunity(user, need(a, "dealId")),
        getStageLabels(user),
      ]);
      if (!o) notFound("deal");
      const d = o!;
      return {
        summary: `${d.name} at ${d.account.name}: ${labels[d.stage] ?? titleCase(d.stage)}, ${fmt.moneyCompact(d.amount)}, closing ${fmt.day(d.closeDate)}, owned by ${d.owner}, grade ${d.grade}.`,
        data: {
          dealId: d.id,
          deal: d.name,
          accountId: d.account.id,
          account: d.account.name,
          stage: d.stage,
          amount: fmt.moneyCompact(d.amount),
          weighted: fmt.moneyCompact(d.weightedValue),
          closeDate: calendarDay(d.closeDate),
          owner: d.owner,
          ownerId: d.ownerId,
          products: d.productCodes,
          competitorPresent: d.competitorPresent,
          budgetConfirmed: d.budgetConfirmed,
          grade: d.grade,
          score: d.score,
          lastActivity: fmt.isoDate(d.lastActivityAt),
          lostReason: d.lostReason,
          committee: d.committee.map((m) => ({
            memberId: m.id,
            name: m.name,
            title: m.title,
            role: m.role,
            engaged: m.engaged,
          })),
          contacts: d.contacts,
          recentActivity: d.events
            .slice(0, 5)
            .map((e) => ({ type: e.type, title: e.title, date: fmt.isoDate(e.occurredAt) })),
        },
        links: [dealLink(d.id, d.name, d.account.name)],
      };
    },
  },
  {
    name: "account_overview",
    kind: "read",
    description:
      "One account at a glance: sector, tier, lifecycle, owner, ARR, pipeline, engagement and health.",
    parameters: { accountId: str("Account id", true) },
    activity: "Reading the account",
    allowed: canDo("records.view"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const o = await getAccountOverview(user, need(a, "accountId"));
      if (!o) notFound("account");
      const x = o!;
      return {
        summary: `${x.name}: ${x.sectorName}, ${titleCase(x.lifecycle)}, owned by ${x.owner}. ARR ${fmt.moneyCompact(x.arr)}, ${x.openDeals} open deals worth ${fmt.moneyCompact(x.pipeline)}, health ${pct(x.healthScore)}.`,
        data: {
          accountId: x.id,
          account: x.name,
          city: x.city,
          sector: x.sectorName,
          tier: x.tier,
          lifecycle: x.lifecycle,
          owner: x.owner,
          arr: fmt.moneyCompact(x.arr),
          openDeals: x.openDeals,
          pipeline: fmt.moneyCompact(x.pipeline),
          weightedPipeline: fmt.moneyCompact(x.weightedPipeline),
          engagementScore: x.engagementScore,
          health: pct(x.healthScore),
        },
        links: [accountLink(x.id, x.name)],
      };
    },
  },
  {
    name: "list_contacts",
    kind: "read",
    description: "The people at an account, most influential first, with contact ids.",
    parameters: { accountId: str("Account id", true) },
    activity: "Looking up contacts",
    allowed: canDo("records.view"),
    async run(user, a) {
      const id = need(a, "accountId");
      const rows = await listContacts(user, id);
      if (!rows) notFound("account");
      return {
        summary: rows!.length
          ? `${rows!.length} contacts: ${rows!
              .slice(0, 5)
              .map((c) => `${c.firstName} ${c.lastName}`)
              .join(", ")}.`
          : "This account has no contacts yet.",
        data: {
          contacts: rows!.map((c) => ({
            contactId: c.id,
            name: `${c.firstName} ${c.lastName}`,
            title: c.title,
            email: c.email,
            phone: c.phone,
            influence: c.influence,
            stance: c.stance,
          })),
        },
        links: [
          {
            label: "Contacts",
            detail: "Open the account's contacts",
            href: `/accounts?open=${id}&section=contacts`,
          },
        ],
      };
    },
  },
  {
    name: "list_renewals",
    kind: "read",
    description: "Signed contracts ending in the next 90 days, soonest first.",
    parameters: {},
    activity: "Checking renewals",
    allowed: canDo("records.view"),
    async run(user, _a, now) {
      const fmt = await formatterFor(user.organisationId);
      const rows = await listRenewals(user, now);
      return {
        summary: rows.length
          ? `${rows.length} contracts end within 90 days: ${rows
              .slice(0, 5)
              .map((r) => `${r.accountName} in ${r.days} days`)
              .join(", ")}.`
          : "No contracts end in the next 90 days.",
        data: {
          renewals: rows.map((r) => ({
            contractId: r.id,
            contract: r.title,
            account: r.accountName,
            annualValue: fmt.moneyCompact(r.annualValue),
            endDate: r.endDate,
            daysLeft: r.days,
          })),
        },
        links: rows.slice(0, 5).map((r) => contractLink(r.id, r.title)),
      };
    },
  },
  {
    name: "list_insights",
    kind: "read",
    description:
      "Open insights the rules found: risks and opportunities across accounts and deals, with insight ids.",
    parameters: {},
    activity: "Reading your insights",
    allowed: canDo("records.view"),
    async run(user, _a, now) {
      const feed = await listInsights(user, { severity: null }, now);
      const open = feed.items.filter((i) => !("dismissed" in i && i.dismissed));
      return {
        summary: open.length
          ? `${open.length} open insights. ${open
              .slice(0, 3)
              .map((i) => i.title)
              .join(". ")}.`
          : "No open insights right now.",
        data: {
          insights: open.slice(0, 20).map((i) => ({
            insightId: i.id,
            type: i.type,
            severity: i.severity,
            title: i.title,
            detail: i.body,
          })),
        },
        links: [{ label: "Insights", detail: "Open Intelligence", href: "/intelligence" }],
      };
    },
  },
  {
    name: "list_recommendations",
    kind: "read",
    description:
      "Products the rules recommend offering an account, with adoption probability, value and reasons.",
    parameters: { accountId: str("Account id", true) },
    activity: "Checking recommendations",
    allowed: canDo("records.view"),
    async run(user, a, now) {
      const fmt = await formatterFor(user.organisationId);
      const id = need(a, "accountId");
      const cards = await listRecommendations(user, id, now);
      if (!cards) notFound("account");
      return {
        summary: cards!.length
          ? cards!
              .slice(0, 3)
              .map(
                (c) =>
                  `${c.productName}: ${pct(c.probability)}, ${fmt.moneyCompact(c.estimatedValue)} a year.`,
              )
              .join(" ")
          : "No recommendations for this account.",
        data: {
          recommendations: cards!.map((c) => ({
            product: c.productName,
            code: c.productCode,
            probability: pct(c.probability),
            annualValue: fmt.moneyCompact(c.estimatedValue),
            reasons: c.reasons,
          })),
        },
        links: [accountLink(id, "Recommendations", "Open Account 360")],
      };
    },
  },
  {
    name: "list_contracts",
    kind: "read",
    description: "Contracts, newest first, optionally matching words in the title or account.",
    parameters: { query: str("Words to match") },
    activity: "Looking up contracts",
    allowed: canDo("records.view"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const { rows, total } = await listContracts(user, text(a, "query") ?? "");
      return {
        summary: total
          ? `${total} contracts. ${rows
              .slice(0, 3)
              .map((r) => `${r.title} (${titleCase(r.status)})`)
              .join(", ")}.`
          : "No contracts match.",
        data: {
          total,
          contracts: rows.slice(0, 20).map((r) => ({
            contractId: r.id,
            title: r.title,
            status: r.status,
            account: r.accountName,
            accountId: r.accountId,
            annualValue: fmt.moneyCompact(r.annualValue),
            start: r.startDate,
            end: r.endDate,
            hasPdf: r.hasPdf,
          })),
        },
        links: rows.slice(0, 5).map((r) => contractLink(r.id, r.title)),
      };
    },
  },
  {
    name: "get_contract",
    kind: "read",
    description: "One contract: status, account, value, dates and signers.",
    parameters: { contractId: str("Contract id", true) },
    activity: "Opening the contract",
    allowed: canDo("records.view"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const c = await getContract(user, need(a, "contractId"));
      if (!c) notFound("contract");
      const x = c!;
      return {
        summary: `${x.title} for ${x.accountName}: ${titleCase(x.status)}, ${fmt.moneyCompact(x.annualValue)} a year, ${x.startDate} to ${x.endDate}.`,
        data: {
          contractId: x.id,
          title: x.title,
          status: x.status,
          account: x.accountName,
          annualValue: fmt.moneyCompact(x.annualValue),
          start: x.startDate,
          end: x.endDate,
          hasPdf: x.hasPdf,
          deal: x.opportunityName,
          signers: x.signers.map((s) => ({
            name: s.name,
            email: s.email,
            signed: Boolean(s.signedAt),
          })),
        },
        links: [contractLink(x.id, x.title)],
      };
    },
  },
  {
    name: "list_contract_templates",
    kind: "read",
    description: "Contract templates, with ids, for create_contract.",
    parameters: {},
    activity: "Looking up templates",
    allowed: canDo("contracts.send"),
    async run(user) {
      const rows = await listTemplates(user);
      return {
        summary: rows.length
          ? `Templates: ${rows.map((t) => t.name).join(", ")}.`
          : "There are no contract templates yet.",
        data: { templates: rows.map((t) => ({ templateId: t.id, name: t.name })) },
      };
    },
  },
  {
    name: "list_leads",
    kind: "read",
    description:
      "Leads, newest first, optionally matching a company or contact, with lead ids and owners.",
    parameters: {
      query: str("Company or contact"),
      status: str("Only this status", false, EDITABLE_LEAD_STATUSES),
    },
    activity: "Looking up leads",
    allowed: canDo("records.view"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const status = text(a, "status");
      const r = await listLeads(user, {
        q: text(a, "query") ?? "",
        status: status ? [status as (typeof EDITABLE_LEAD_STATUSES)[number]] : [],
        sector: [],
        page: 1,
        pageSize: 25,
      });
      return {
        summary: r.total
          ? `${r.total} leads. ${r.rows
              .slice(0, 5)
              .map((l) => `${l.company} (${titleCase(l.status)})`)
              .join(", ")}.`
          : "No leads match.",
        data: {
          total: r.total,
          leads: r.rows.map((l) => ({
            leadId: l.id,
            company: l.company,
            contact: l.contactName,
            email: l.email,
            phone: l.phone,
            sector: l.sector,
            status: l.status,
            owner: l.owner,
            created: fmt.isoDate(l.createdAt),
          })),
        },
        links: r.rows.slice(0, 3).map((l) => leadLink(l.company)),
      };
    },
  },
  {
    name: "list_engagement",
    kind: "read",
    description:
      "Recent engagement events (site visits, demos, events, meetings, calls, notes), newest first, optionally matching words.",
    parameters: { query: str("Account or words to match") },
    activity: "Reading recent engagement",
    allowed: canDo("records.view"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const r = await listEngagementEvents(user, { q: text(a, "query") ?? "", types: [], page: 1 });
      return {
        summary: r.rows.length
          ? `Latest: ${r.rows
              .slice(0, 3)
              .map((e) => `${e.title} at ${e.accountName} on ${fmt.date(e.occurredAt)}`)
              .join("; ")}.`
          : "No engagement logged yet.",
        data: {
          events: r.rows.slice(0, 15).map((e) => ({
            type: e.type,
            title: e.title,
            account: e.accountName,
            accountId: e.accountId,
            contact: e.contact,
            deal: e.opportunity,
            date: fmt.isoDate(e.occurredAt),
            points: e.points,
          })),
        },
        links: [{ label: "Engagement", detail: "Open the event log", href: "/engagement" }],
      };
    },
  },
  {
    name: "account_plan",
    kind: "read",
    description:
      "A strategic (Tier 1 or 2) account's plan: objectives, strategy, playbook tasks with their index, and its deals' buying committees.",
    parameters: { accountId: str("Account id", true) },
    activity: "Reading the account plan",
    allowed: canDo("abm.manage"),
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const d = await getAbmAccount(user, need(a, "accountId"));
      if (!d) notFound("strategic account");
      const x = d!;
      return {
        summary: x.plan
          ? `${x.name} has a plan with ${x.plan.playbook.length} playbook tasks, ${x.plan.playbook.filter((t) => t.done).length} done.`
          : `${x.name} has no account plan yet.`,
        data: {
          account: x.name,
          objectives: x.plan?.objectives ?? null,
          strategy: x.plan?.strategy ?? null,
          playbook: (x.plan?.playbook ?? []).map((t, index) => ({
            index,
            task: t.task,
            done: t.done,
            due: t.dueDate,
          })),
          deals: x.deals.map((dl) => ({
            dealId: dl.id,
            deal: dl.name,
            stage: dl.stage,
            amount: fmt.moneyCompact(dl.amount),
          })),
        },
        links: [{ label: x.name, detail: "Open the ABM plan", href: `/accounts/abm?open=${x.id}` }],
      };
    },
  },
  {
    name: "list_people",
    kind: "read",
    description: "People in the organisation a record can be assigned to, with user ids.",
    parameters: {},
    activity: "Looking up your team",
    allowed: assigns,
    async run(user) {
      const [a, b] = await Promise.all([listAccountOwnerOptions(user), listLeadOwnerOptions(user)]);
      const people = [...new Map([...a, ...b].map((p) => [p.id, p])).values()];
      return {
        summary: `${people.length} people can own records.`,
        data: { people: people.map((p) => ({ userId: p.id, name: p.name })) },
      };
    },
  },
  {
    name: "list_products",
    kind: "read",
    description: "The product catalogue: codes, names, categories and list prices.",
    parameters: {},
    activity: "Reading the catalogue",
    allowed: canDo("records.view"),
    async run(user) {
      const fmt = await formatterFor(user.organisationId);
      const rows = await tenantDb(user.organisationId).product.findMany({
        select: { code: true, name: true, category: true, listPrice: true },
        orderBy: [{ category: "asc" }, { name: "asc" }],
      });
      return {
        summary: `${rows.length} products in the catalogue.`,
        data: {
          products: rows.map((p) => ({
            code: p.code,
            name: p.name,
            category: p.category,
            listPrice: fmt.moneyCompact(p.listPrice),
          })),
        },
      };
    },
  },
  {
    name: "list_notifications",
    kind: "read",
    description: "The user's latest notifications, with ids and whether they are read.",
    parameters: {},
    activity: "Checking notifications",
    allowed: ALL,
    async run(user) {
      const rows = await listNotifications(user);
      const unread = rows.filter((n) => !n.read).length;
      return {
        summary: `${unread} unread notifications.`,
        data: {
          notifications: rows
            .slice(0, 15)
            .map((n) => ({ notificationId: n.id, title: n.title, body: n.body, read: n.read })),
        },
      };
    },
  },
  {
    name: "list_users",
    kind: "read",
    description:
      "Admin: the organisation's users, roles and whether they are active; pending invitations; API keys.",
    parameters: {},
    activity: "Reading users and access",
    allowed: admin,
    async run(user) {
      const [users, invites, keys] = await Promise.all([
        listUsers(user),
        listInvites(user),
        listApiKeys(user),
      ]);
      return {
        summary: `${users.filter((u) => u.active).length} active users, ${invites.length} invitations, ${keys.length} API keys.`,
        data: {
          users: users.map((u) => ({
            userId: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            active: u.active,
          })),
          invitations: invites.map((i) => ({
            inviteId: i.id,
            email: i.email,
            role: i.role,
            expired: i.expired,
          })),
          apiKeys: keys.map((k) => ({ keyId: k.id, name: k.name, owner: k.owner })),
        },
        links: [{ label: "Settings", detail: "Users and access", href: "/settings" }],
      };
    },
  },
  {
    name: "integration_log",
    kind: "read",
    description:
      "Admin: the latest calls to the integrations (SMS, telephony, ERP, email) and whether they worked.",
    parameters: {},
    activity: "Reading the integration log",
    allowed: admin,
    async run(user) {
      const fmt = await formatterFor(user.organisationId);
      const rows = await listIntegrationLog(user);
      const failed = rows.filter((r) => r.failed).length;
      return {
        summary: `${rows.length} recent integration calls, ${failed} failed.`,
        data: {
          calls: rows.slice(0, 15).map((r) => ({
            adapter: r.adapter,
            action: r.op,
            failed: r.failed,
            detail: r.detail,
            at: fmt.isoDate(r.at),
          })),
        },
      };
    },
  },
];

// ---------- Write tools ----------

const WRITES: ToolDef[] = [
  // Deals
  {
    name: "create_deal",
    kind: "write",
    description: "Create a deal (opportunity) on an account. The user becomes its owner.",
    parameters: {
      accountId: str("Account id", true),
      name: str("Deal name, for example CLOUD expansion", true),
      amount: num("Annual value in the organisation's currency", true),
      closeDate: str("Expected close date, YYYY-MM-DD", true),
      products: list("Product codes"),
      stage: str(`Starting stage: ${STAGE_HINT}; an open stage only. Left out: the first stage`),
    },
    activity: "Creating the deal",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts", "/dashboard"],
    async describe(user, a) {
      const fmt = await formatterFor(user.organisationId);
      return `Create the deal "${need(a, "name")}" on ${await accountName(user, need(a, "accountId"))}, ${fmt.moneyCompact(toMinorUnits(number(a, "amount") ?? 0, fmt.currency))} a year, closing ${need(a, "closeDate")}?`;
    },
    async run(user, a) {
      const o = await createOpportunity(user, {
        accountId: need(a, "accountId"),
        name: need(a, "name"),
        amount: number(a, "amount"),
        closeDate: need(a, "closeDate"),
        productCodes: strings(a, "products") ?? [],
        stage: stageKeyArg(text(a, "stage")) ?? "",
      });
      return { summary: `Created the deal ${o.name}.`, links: [dealLink(o.id, o.name)] };
    },
  },
  {
    name: "update_deal",
    kind: "write",
    description:
      "Change a deal's name, amount, close date, products, competitor or budget flags. Only the fields given change. Use move_deal for the stage and reassign_owner for the owner.",
    parameters: {
      dealId: str("Deal id", true),
      name: str("New name"),
      amount: num("New annual value in the organisation's currency"),
      closeDate: str("New expected close date, YYYY-MM-DD"),
      products: list("New product codes (replaces the list)"),
      competitorPresent: bool("A competitor is in the deal"),
      budgetConfirmed: bool("The budget is confirmed"),
    },
    activity: "Updating the deal",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts", "/dashboard"],
    async describe(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const name = await dealName(user, need(a, "dealId"));
      const parts = [
        text(a, "name") && `rename it to "${text(a, "name")}"`,
        number(a, "amount") !== undefined &&
          `set the amount to ${fmt.moneyCompact(toMinorUnits(number(a, "amount")!, fmt.currency))}`,
        text(a, "closeDate") && `set the close date to ${text(a, "closeDate")}`,
        strings(a, "products") && `set the products to ${strings(a, "products")!.join(", ")}`,
        flag(a, "competitorPresent") !== undefined &&
          (flag(a, "competitorPresent") ? "mark a competitor present" : "mark no competitor"),
        flag(a, "budgetConfirmed") !== undefined &&
          (flag(a, "budgetConfirmed")
            ? "mark the budget confirmed"
            : "mark the budget unconfirmed"),
      ].filter(Boolean);
      if (!parts.length) throw new AppError("VALIDATION", "Say what to change on the deal.");
      return `Update ${name}: ${parts.join(", ")}?`;
    },
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const o = await getOpportunity(user, need(a, "dealId"));
      if (!o) notFound("deal");
      const d = o!;
      const saved = await updateOpportunity(user, d.id, {
        accountId: d.account.id,
        name: text(a, "name") ?? d.name,
        amount: number(a, "amount") ?? fmt.major(d.amount),
        closeDate: text(a, "closeDate") ?? calendarDay(d.closeDate),
        productCodes: strings(a, "products") ?? d.productCodes,
        competitorPresent: flag(a, "competitorPresent") ?? d.competitorPresent,
        budgetConfirmed: flag(a, "budgetConfirmed") ?? d.budgetConfirmed,
      });
      return { summary: `Updated ${saved.name}.`, links: [dealLink(saved.id, saved.name)] };
    },
  },
  {
    name: "move_deal",
    kind: "write",
    description: `Move a deal to another stage of the organisation's pipeline, including won (${WON_STAGE}) or lost (${LOST_STAGE}, which needs a lost reason).`,
    parameters: {
      dealId: str("Deal id", true),
      stage: str(`Target stage: ${STAGE_HINT}`, true),
      lostReason: str(`Why it was lost; required for ${LOST_STAGE}`, false, LOST_REASONS),
      lostNote: str("A short note on the loss"),
    },
    activity: "Moving the deal",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts", "/dashboard", "/forecast"],
    async describe(user, a) {
      const [name, labels] = await Promise.all([
        dealName(user, need(a, "dealId")),
        getStageLabels(user),
      ]);
      const stage = stageKeyArg(need(a, "stage"))!;
      if (stage === WON_STAGE) return `Mark ${name} as won?`;
      if (stage === LOST_STAGE) {
        if (!text(a, "lostReason")) throw new AppError("VALIDATION", "Say why the deal was lost.");
        return `Mark ${name} as lost (${text(a, "lostReason")})?`;
      }
      if (!(stage in labels)) {
        throw new AppError(
          "VALIDATION",
          `The pipeline has no stage ${stage}. Its stages are ${Object.keys(labels).join(", ")}.`,
        );
      }
      return `Move ${name} to ${labels[stage]}?`;
    },
    async run(user, a) {
      const o = await changeOpportunityStage(user, need(a, "dealId"), {
        stage: stageKeyArg(need(a, "stage")),
        lostReason: text(a, "lostReason"),
        lostNote: text(a, "lostNote"),
      });
      const labels = await getStageLabels(user);
      return {
        summary: `${o.name} is now in ${labels[o.stage]}.`,
        links: [dealLink(o.id, o.name)],
      };
    },
  },
  {
    name: "log_activity",
    kind: "write",
    description:
      "Log a note, call or meeting on a deal. It shows on the deal's and the account's timeline.",
    parameters: {
      dealId: str("Deal id", true),
      type: str("What it was", true, ACTIVITY_TYPES),
      title: str("What happened, a few words", true),
      details: str("Longer notes"),
      contactId: str("Contact id of who it was with"),
      date: str("When, YYYY-MM-DD; blank means now"),
    },
    activity: "Logging the activity",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts", "/engagement"],
    async describe(user, a) {
      return `Log a ${need(a, "type").toLowerCase()} on ${await dealName(user, need(a, "dealId"))}: "${need(a, "title")}"?`;
    },
    async run(user, a) {
      const id = need(a, "dealId");
      await logActivity(user, id, {
        type: need(a, "type"),
        title: need(a, "title"),
        body: text(a, "details") ?? "",
        contactId: text(a, "contactId") ?? "",
        occurredAt: text(a, "date") ?? "",
      });
      return {
        summary: `Logged "${need(a, "title")}".`,
        links: [dealLink(id, "The deal", "Open its timeline")],
      };
    },
  },
  {
    name: "reassign_owner",
    kind: "write",
    description:
      "Hand a deal, an account or a lead to another person (managers and admins). Get the user id from list_people.",
    parameters: {
      recordType: str("What to reassign", true, ["deal", "account", "lead"]),
      recordId: str("Its id", true),
      userId: str("The new owner's user id", true),
    },
    activity: "Reassigning the owner",
    allowed: assigns,
    revalidate: ["/pipeline", "/accounts", "/leads"],
    async describe(user, a) {
      const id = need(a, "recordId");
      const to = await userName(user, need(a, "userId"));
      const kind = need(a, "recordType");
      const name =
        kind === "deal"
          ? await dealName(user, id)
          : kind === "account"
            ? await accountName(user, id)
            : ((await getLead(user, id))?.company ?? notFound("lead"));
      return `Hand ${name} to ${to}?`;
    },
    async run(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const id = need(a, "recordId");
      const ownerId = need(a, "userId");
      const kind = need(a, "recordType");
      if (kind === "deal") {
        const d = await getOpportunity(user, id);
        if (!d) notFound("deal");
        await updateOpportunity(user, id, {
          accountId: d!.account.id,
          name: d!.name,
          amount: fmt.major(d!.amount),
          closeDate: calendarDay(d!.closeDate),
          productCodes: d!.productCodes,
          competitorPresent: d!.competitorPresent,
          budgetConfirmed: d!.budgetConfirmed,
          ownerId,
        });
        return {
          summary: `${d!.name} now belongs to ${await userName(user, ownerId)}.`,
          links: [dealLink(id, d!.name)],
        };
      }
      if (kind === "account") {
        const f = await getAccountEditFields(user, id);
        if (!f) notFound("account");
        await updateAccount(user, id, { ...accountFields(f!), ownerId });
        return {
          summary: `${f!.name} now belongs to ${await userName(user, ownerId)}.`,
          links: [accountLink(id, f!.name)],
        };
      }
      const l = await getLead(user, id);
      if (!l) notFound("lead");
      await updateLead(user, id, { ...leadFields(l!), ownerId });
      return {
        summary: `${l!.company} now belongs to ${await userName(user, ownerId)}.`,
        links: [leadLink(l!.company)],
      };
    },
  },
  // Accounts and contacts
  {
    name: "update_account",
    kind: "write",
    description: "Change an account's details. Only the fields given change.",
    parameters: {
      accountId: str("Account id", true),
      name: str("New name"),
      sector: str(`Sector: ${SECTOR_HINT}`),
      tier: str("Tier", false, ["TIER1", "TIER2", "TIER3"]),
      lifecycle: str("Lifecycle", false, [
        "PROSPECT",
        "ONBOARDING",
        "ACTIVE",
        "AT_RISK",
        "CHURNED",
      ]),
      city: str("City"),
      website: str("Website"),
      employees: { type: "integer", description: "Employees" },
      sites: { type: "integer", description: "Sites, 1 or more" },
    },
    activity: "Updating the account",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const name = await accountName(user, need(a, "accountId"));
      const changes = [
        "name",
        "sector",
        "tier",
        "lifecycle",
        "city",
        "website",
        "employees",
        "sites",
      ]
        .filter((k) => a[k] !== undefined)
        .map((k) => `${k} to ${String(a[k])}`);
      if (!changes.length) throw new AppError("VALIDATION", "Say what to change on the account.");
      return `Update ${name}: set ${changes.join(", ")}?`;
    },
    async run(user, a) {
      const f = await getAccountEditFields(user, need(a, "accountId"));
      if (!f) notFound("account");
      const base = accountFields(f!);
      const saved = await updateAccount(user, f!.id, {
        ...base,
        ...Object.fromEntries(
          ["name", "sector", "tier", "lifecycle", "city", "website", "employees", "sites"]
            .filter((k) => a[k] !== undefined)
            .map((k) => [k, String(a[k])]),
        ),
      });
      return { summary: `Updated ${saved.name}.`, links: [accountLink(saved.id, saved.name)] };
    },
  },
  {
    name: "create_contact",
    kind: "write",
    description: "Add a person to an account.",
    parameters: {
      accountId: str("Account id", true),
      firstName: str("First name", true),
      lastName: str("Last name", true),
      title: str("Job title"),
      email: str("Email"),
      phone: str("Phone"),
      influence: { type: "integer", description: "Influence 1 to 5 (default 3)" },
      stance: str("Stance (default NEUTRAL)", false, ["SUPPORTER", "NEUTRAL", "SKEPTIC"]),
    },
    activity: "Adding the contact",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      return `Add ${need(a, "firstName")} ${need(a, "lastName")}${text(a, "title") ? `, ${text(a, "title")},` : ""} to ${await accountName(user, need(a, "accountId"))}?`;
    },
    async run(user, a) {
      const id = need(a, "accountId");
      const c = await createContact(user, id, {
        firstName: need(a, "firstName"),
        lastName: need(a, "lastName"),
        title: text(a, "title") ?? "",
        email: text(a, "email") ?? "",
        phone: text(a, "phone") ?? "",
        influence: String(number(a, "influence") ?? 3),
        stance: text(a, "stance") ?? "NEUTRAL",
      });
      return {
        summary: `Added ${c.firstName} ${c.lastName}.`,
        links: [
          {
            label: `${c.firstName} ${c.lastName}`,
            detail: "Open the account's contacts",
            href: `/accounts?open=${id}&section=contacts`,
          },
        ],
      };
    },
  },
  {
    name: "update_contact",
    kind: "write",
    description: "Change a contact's details. Only the fields given change.",
    parameters: {
      contactId: str("Contact id", true),
      firstName: str("First name"),
      lastName: str("Last name"),
      title: str("Job title"),
      email: str("Email"),
      phone: str("Phone"),
      influence: { type: "integer", description: "Influence 1 to 5" },
      stance: str("Stance", false, ["SUPPORTER", "NEUTRAL", "SKEPTIC"]),
    },
    activity: "Updating the contact",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      const changes = ["firstName", "lastName", "title", "email", "phone", "influence", "stance"]
        .filter((k) => a[k] !== undefined)
        .map((k) => `${k} to ${String(a[k])}`);
      if (!changes.length) throw new AppError("VALIDATION", "Say what to change on the contact.");
      return `Update ${c.firstName} ${c.lastName}: set ${changes.join(", ")}?`;
    },
    async run(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      const pick = (k: string, cur: string | number | null) =>
        a[k] !== undefined ? String(a[k]) : cur === null ? "" : String(cur);
      const saved = await updateContact(user, c.id, {
        firstName: pick("firstName", c.firstName),
        lastName: pick("lastName", c.lastName),
        title: pick("title", c.title),
        email: pick("email", c.email),
        phone: pick("phone", c.phone),
        influence: pick("influence", c.influence),
        stance: pick("stance", c.stance),
      });
      return {
        summary: `Updated ${saved.firstName} ${saved.lastName}.`,
        links: [
          {
            label: `${saved.firstName} ${saved.lastName}`,
            detail: "Open the account's contacts",
            href: `/accounts?open=${c.accountId}&section=contacts`,
          },
        ],
      };
    },
  },
  {
    name: "delete_contact",
    kind: "write",
    description: "Remove a contact from an account.",
    parameters: { contactId: str("Contact id", true) },
    activity: "Removing the contact",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      return `Remove ${c.firstName} ${c.lastName} from ${await accountName(user, c.accountId)}? This cannot be undone.`;
    },
    async run(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      await deleteContact(user, c.id);
      return { summary: `Removed ${c.firstName} ${c.lastName}.` };
    },
  },
  // Leads
  {
    name: "create_lead",
    kind: "write",
    description: "Add a lead. A rep's new lead is theirs; a manager's goes to the pool.",
    parameters: {
      company: str("Company", true),
      contactName: str("Contact's full name", true),
      email: str("Email"),
      phone: str("Phone"),
      sector: str(`Sector: ${SECTOR_HINT}`),
      source: str("Where it came from"),
      notes: str("Notes"),
    },
    activity: "Adding the lead",
    allowed: canDo("records.edit"),
    revalidate: ["/leads"],
    async describe(_user, a) {
      return `Add a lead for ${need(a, "company")}, contact ${need(a, "contactName")}?`;
    },
    async run(user, a) {
      const l = await createLead(user, {
        company: need(a, "company"),
        contactName: need(a, "contactName"),
        email: text(a, "email") ?? "",
        phone: text(a, "phone") ?? "",
        sector: text(a, "sector") ?? "",
        source: text(a, "source") ?? "",
        notes: text(a, "notes") ?? "",
      });
      return {
        summary: `Added the lead ${String(l.company)}.`,
        links: [leadLink(String(l.company))],
      };
    },
  },
  {
    name: "update_lead",
    kind: "write",
    description:
      "Change a lead's details or status. Only the fields given change. Use reassign_owner to assign it.",
    parameters: {
      leadId: str("Lead id", true),
      company: str("Company"),
      contactName: str("Contact's full name"),
      email: str("Email"),
      phone: str("Phone"),
      sector: str(`Sector: ${SECTOR_HINT}`),
      status: str("Status", false, EDITABLE_LEAD_STATUSES),
      notes: str("Notes"),
    },
    activity: "Updating the lead",
    allowed: canDo("records.edit"),
    revalidate: ["/leads"],
    async describe(user, a) {
      const l = await getLead(user, need(a, "leadId"));
      if (!l) notFound("lead");
      const changes = ["company", "contactName", "email", "phone", "sector", "status", "notes"]
        .filter((k) => a[k] !== undefined)
        .map((k) => `${k} to ${String(a[k])}`);
      if (!changes.length) throw new AppError("VALIDATION", "Say what to change on the lead.");
      return `Update the lead ${l!.company}: set ${changes.join(", ")}?`;
    },
    async run(user, a) {
      const l = await getLead(user, need(a, "leadId"));
      if (!l) notFound("lead");
      const base = leadFields(l!);
      await updateLead(user, l!.id, {
        ...base,
        ...Object.fromEntries(
          ["company", "contactName", "email", "phone", "sector", "status", "notes"]
            .filter((k) => a[k] !== undefined)
            .map((k) => [k, String(a[k])]),
        ),
      });
      return {
        summary: `Updated the lead ${text(a, "company") ?? l!.company}.`,
        links: [leadLink(l!.company)],
      };
    },
  },
  {
    name: "convert_lead",
    kind: "write",
    description:
      "Convert a lead into an account, a contact and a Qualify deal. Give an existing accountId, or a sector for a new account.",
    parameters: {
      leadId: str("Lead id", true),
      dealName: str("Name for the new deal", true),
      amount: num("Annual value in the organisation's currency", true),
      closeDate: str("Expected close date, YYYY-MM-DD", true),
      products: list("Product codes"),
      accountId: str("Existing account to attach to"),
      sector: str(`Sector for a new account: ${SECTOR_HINT}`),
    },
    activity: "Converting the lead",
    allowed: canDo("records.edit"),
    revalidate: ["/leads", "/pipeline", "/accounts"],
    async describe(user, a) {
      const fmt = await formatterFor(user.organisationId);
      const l = await getLead(user, need(a, "leadId"));
      if (!l) notFound("lead");
      const target = text(a, "accountId")
        ? `on ${await accountName(user, text(a, "accountId")!)}`
        : "on a new account";
      return `Convert ${l!.company} into the deal "${need(a, "dealName")}" ${target}, ${fmt.moneyCompact(toMinorUnits(number(a, "amount") ?? 0, fmt.currency))}, closing ${need(a, "closeDate")}?`;
    },
    async run(user, a) {
      const r = await convertLead(user, need(a, "leadId"), {
        name: need(a, "dealName"),
        amount: number(a, "amount"),
        closeDate: need(a, "closeDate"),
        productCodes: strings(a, "products") ?? [],
        accountId: text(a, "accountId") ?? "",
        sector: text(a, "sector") ?? "",
      });
      const id = (r as { opportunityId?: string }).opportunityId;
      return {
        summary: `Converted the lead into ${need(a, "dealName")}.`,
        links: id ? [dealLink(id, need(a, "dealName"))] : [],
      };
    },
  },
  // Intelligence
  {
    name: "dismiss_insight",
    kind: "write",
    description: "Dismiss an insight for everyone, or bring a dismissed one back.",
    parameters: { insightId: str("Insight id", true), restore: bool("Bring it back instead") },
    activity: "Updating the insight",
    allowed: canDo("records.view"),
    revalidate: ["/intelligence", "/dashboard"],
    async describe(user, a) {
      const i = await tenantDb(user.organisationId).insight.findFirst({
        where: { id: need(a, "insightId") },
        select: { title: true },
      });
      if (!i) notFound("insight");
      return flag(a, "restore")
        ? `Bring back the insight "${i!.title}"?`
        : `Dismiss the insight "${i!.title}" for everyone?`;
    },
    async run(user, a) {
      const r = await setInsightDismissed(user, need(a, "insightId"), !flag(a, "restore"));
      return {
        summary: r.dismissed ? "Dismissed the insight." : "Brought the insight back.",
        links: [{ label: "Insights", detail: "Open Intelligence", href: "/intelligence" }],
      };
    },
  },
  {
    name: "regenerate_recommendations",
    kind: "write",
    description: "Write fresh words for an account's recommendations (managers and admins).",
    parameters: { accountId: str("Account id", true) },
    activity: "Refreshing recommendations",
    allowed: (u) => u.role === "MANAGER" || u.role === "ADMIN",
    revalidate: ["/accounts"],
    async describe(user, a) {
      return `Regenerate the recommendations for ${await accountName(user, need(a, "accountId"))}?`;
    },
    async run(user, a) {
      const cards = await regenerateRecommendations(user, need(a, "accountId"));
      return {
        summary: `Refreshed ${cards.length} recommendations.`,
        links: [accountLink(need(a, "accountId"), "Recommendations")],
      };
    },
  },
  {
    name: "generate_playbook",
    kind: "write",
    description:
      "Add playbook tasks to a strategic account's plan from its deals' next best actions.",
    parameters: { accountId: str("Account id", true) },
    activity: "Generating the playbook",
    allowed: canDo("abm.manage"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      return `Generate playbook tasks for ${await accountName(user, need(a, "accountId"))} from its deal gaps?`;
    },
    async run(user, a) {
      const r = await generatePlaybook(user, need(a, "accountId"));
      return {
        summary: `Added ${r.added} playbook tasks; the plan has ${r.total}.`,
        links: [
          {
            label: "Account plan",
            detail: "Open the ABM plan",
            href: `/accounts/abm?open=${need(a, "accountId")}&panel=plan`,
          },
        ],
      };
    },
  },
  // ABM
  {
    name: "save_account_plan",
    kind: "write",
    description:
      "Set a strategic account's plan objectives and strategy, and optionally add one playbook task. The rest of the playbook is kept.",
    parameters: {
      accountId: str("Account id", true),
      objectives: str("Objectives"),
      strategy: str("Strategy"),
      addTask: str("A playbook task to add"),
      addTaskDue: str("Its due date, YYYY-MM-DD"),
    },
    activity: "Saving the account plan",
    allowed: canDo("abm.manage"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const name = await accountName(user, need(a, "accountId"));
      const parts = [
        text(a, "objectives") && "the objectives",
        text(a, "strategy") && "the strategy",
        text(a, "addTask") && `a task "${text(a, "addTask")}"`,
      ].filter(Boolean);
      if (!parts.length) throw new AppError("VALIDATION", "Say what to change in the plan.");
      return `Save ${parts.join(", ")} on ${name}'s account plan?`;
    },
    async run(user, a) {
      const id = need(a, "accountId");
      const d = await getAbmAccount(user, id);
      if (!d) notFound("strategic account");
      const plan = d!.plan;
      const playbook = [...(plan?.playbook ?? [])];
      if (text(a, "addTask"))
        playbook.push({
          task: text(a, "addTask")!,
          done: false,
          dueDate: text(a, "addTaskDue") ?? null,
        });
      await saveAccountPlan(user, id, {
        objectives: text(a, "objectives") ?? plan?.objectives ?? "",
        strategy: text(a, "strategy") ?? plan?.strategy ?? "",
        playbook,
      });
      return {
        summary: "Saved the account plan.",
        links: [
          { label: d!.name, detail: "Open the ABM plan", href: `/accounts/abm?open=${id}&panel=plan` },
        ],
      };
    },
  },
  {
    name: "set_playbook_task_done",
    kind: "write",
    description:
      "Tick or untick a playbook task on a strategic account's plan. Get the index from account_plan.",
    parameters: {
      accountId: str("Account id", true),
      index: { type: "integer", description: "Task index", required: true },
      done: bool("Done or not", true),
    },
    activity: "Updating the playbook",
    allowed: canDo("abm.manage"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const d = await getAbmAccount(user, need(a, "accountId"));
      const t = d?.plan?.playbook[number(a, "index") ?? -1];
      if (!t) notFound("playbook task");
      return `${flag(a, "done") ? "Tick" : "Untick"} "${t!.task}" on ${d!.name}'s playbook?`;
    },
    async run(user, a) {
      const id = need(a, "accountId");
      const d = await getAbmAccount(user, id);
      const index = number(a, "index") ?? -1;
      const t = d?.plan?.playbook[index];
      if (!t) notFound("playbook task");
      await setPlaybookTaskDone(user, id, { index, task: t!.task, done: flag(a, "done") === true });
      return { summary: `${flag(a, "done") ? "Ticked" : "Unticked"} "${t!.task}".` };
    },
  },
  {
    name: "add_committee_member",
    kind: "write",
    description: "Add a contact to a deal's buying committee.",
    parameters: {
      dealId: str("Deal id", true),
      contactId: str("Contact id (from the deal's account)", true),
      role: str("Committee role", true, [
        "ECONOMIC_BUYER",
        "CHAMPION",
        "TECHNICAL",
        "PROCUREMENT",
        "USER",
        "INFLUENCER",
        "BLOCKER",
      ]),
      engaged: bool("Engaged already"),
    },
    activity: "Updating the committee",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts"],
    async describe(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      return `Add ${c.firstName} ${c.lastName} to ${await dealName(user, need(a, "dealId"))}'s committee as ${titleCase(need(a, "role"))}?`;
    },
    async run(user, a) {
      await addCommitteeMember(user, need(a, "dealId"), {
        contactId: need(a, "contactId"),
        role: need(a, "role"),
        engaged: String(flag(a, "engaged") ?? false),
      });
      return {
        summary: "Added them to the buying committee.",
        links: [dealLink(need(a, "dealId"), "The deal", "Open its committee")],
      };
    },
  },
  {
    name: "update_committee_member",
    kind: "write",
    description:
      "Change a committee member's role or engaged flag. Get the member id from get_deal.",
    parameters: {
      memberId: str("Committee member id", true),
      role: str("Committee role", true, [
        "ECONOMIC_BUYER",
        "CHAMPION",
        "TECHNICAL",
        "PROCUREMENT",
        "USER",
        "INFLUENCER",
        "BLOCKER",
      ]),
      engaged: bool("Engaged", true),
    },
    activity: "Updating the committee",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts"],
    async describe(_user, a) {
      return `Set this committee member to ${titleCase(need(a, "role"))}, ${flag(a, "engaged") ? "engaged" : "not engaged"}?`;
    },
    async run(user, a) {
      await updateCommitteeMember(user, need(a, "memberId"), {
        role: need(a, "role"),
        engaged: String(flag(a, "engaged") ?? false),
      });
      return { summary: "Updated the committee member." };
    },
  },
  {
    name: "remove_committee_member",
    kind: "write",
    description: "Take someone off a deal's buying committee. Get the member id from get_deal.",
    parameters: { memberId: str("Committee member id", true) },
    activity: "Updating the committee",
    allowed: canDo("records.edit"),
    revalidate: ["/pipeline", "/accounts"],
    async describe() {
      return "Remove this person from the buying committee?";
    },
    async run(user, a) {
      await removeCommitteeMember(user, need(a, "memberId"));
      return { summary: "Removed them from the committee." };
    },
  },
  // Engagement
  {
    name: "log_engagement",
    kind: "write",
    description:
      "Log a site visit, demo, event or meeting on an account. Adds to its engagement score.",
    parameters: {
      accountId: str("Account id", true),
      type: str("What it was", true, LOGGABLE_TYPES),
      title: str("What it was, a few words", true),
      date: str("When, YYYY-MM-DD", true),
      dealId: str("Deal id it was about"),
      contactId: str("Contact id"),
      productCode: str("Product code shown"),
      details: str("Notes"),
    },
    activity: "Logging the engagement",
    allowed: canDo("engagement.log"),
    revalidate: ["/engagement", "/accounts"],
    async describe(user, a) {
      return `Log a ${titleCase(need(a, "type")).toLowerCase()} "${need(a, "title")}" on ${await accountName(user, need(a, "accountId"))} for ${need(a, "date")}?`;
    },
    async run(user, a) {
      const { engagementScore } = await logEngagementEvent(user, {
        type: need(a, "type"),
        accountId: need(a, "accountId"),
        title: need(a, "title"),
        date: need(a, "date"),
        opportunityId: text(a, "dealId") ?? "",
        contactId: text(a, "contactId") ?? "",
        productCode: text(a, "productCode") ?? "",
        body: text(a, "details") ?? "",
      });
      return {
        summary: `Logged it. The account's engagement score is now ${engagementScore}.`,
        links: [accountLink(need(a, "accountId"), "The account")],
      };
    },
  },
  // Contracts
  {
    name: "create_contract",
    kind: "write",
    description:
      "Draft a contract for an account from a template, prefilled from the account and, if given, a won deal.",
    parameters: {
      accountId: str("Account id", true),
      templateId: str("Template id from list_contract_templates", true),
      dealId: str("Deal id"),
      title: str("Contract title"),
    },
    activity: "Drafting the contract",
    allowed: canDo("contracts.send"),
    revalidate: ["/contracts"],
    async describe(user, a) {
      return `Draft a contract for ${await accountName(user, need(a, "accountId"))}${text(a, "title") ? ` titled "${text(a, "title")}"` : ""}?`;
    },
    async run(user, a) {
      const p = await prefillFor(user, need(a, "accountId"), text(a, "dealId") ?? null);
      if (!p) notFound("account");
      const c = await createContract(user, {
        templateId: need(a, "templateId"),
        accountId: need(a, "accountId"),
        opportunityId: text(a, "dealId") ?? "",
        title: text(a, "title") ?? "",
        values: p!.values,
      });
      return { summary: "Drafted the contract.", links: [contractLink(c.id, "The contract")] };
    },
  },
  {
    name: "generate_contract_pdf",
    kind: "write",
    description: "Make the PDF of a draft contract, ready to send.",
    parameters: { contractId: str("Contract id", true) },
    activity: "Making the PDF",
    allowed: canDo("contracts.send"),
    revalidate: ["/contracts"],
    async describe(user, a) {
      const c = await getContract(user, need(a, "contractId"));
      if (!c) notFound("contract");
      return `Generate the PDF of ${c!.title}?`;
    },
    async run(user, a) {
      const c = await generateContractPdf(user, need(a, "contractId"));
      return { summary: "Generated the PDF.", links: [contractLink(c.id, "The contract")] };
    },
  },
  {
    name: "send_contract",
    kind: "write",
    description: "Send a contract (with its PDF) to up to five signers by email.",
    parameters: {
      contractId: str("Contract id", true),
      signerNames: list("Signers' names, in order", true),
      signerEmails: list("Signers' emails, same order", true),
    },
    activity: "Sending the contract",
    allowed: canDo("contracts.send"),
    revalidate: ["/contracts"],
    async describe(user, a) {
      const c = await getContract(user, need(a, "contractId"));
      if (!c) notFound("contract");
      const emails = strings(a, "signerEmails") ?? [];
      return `Send ${c!.title} for signature to ${emails.join(", ")}?`;
    },
    async run(user, a) {
      const names = strings(a, "signerNames") ?? [];
      const emails = strings(a, "signerEmails") ?? [];
      if (names.length !== emails.length)
        throw new AppError("VALIDATION", "Give a name for each signer's email.");
      const c = await sendContract(user, need(a, "contractId"), {
        signers: names.map((name, i) => ({ name, email: emails[i]! })),
      });
      return {
        summary: "Sent the contract for signature.",
        links: [contractLink(c.id, "The contract")],
      };
    },
  },
  // Notifications
  {
    name: "mark_notifications_read",
    kind: "write",
    description: "Mark one notification as read, or all of them when no id is given.",
    parameters: { notificationId: str("Notification id; blank for all") },
    activity: "Clearing notifications",
    allowed: ALL,
    revalidate: ["/dashboard"],
    async describe(_user, a) {
      return text(a, "notificationId")
        ? "Mark this notification as read?"
        : "Mark all your notifications as read?";
    },
    async run(user, a) {
      const id = text(a, "notificationId");
      if (id) {
        await markNotificationRead(user, id);
        return { summary: "Marked it as read." };
      }
      const n = await markAllNotificationsRead(user);
      return { summary: `Marked ${n} notifications as read.` };
    },
  },
  // Integrations
  {
    name: "call_contact",
    kind: "write",
    description: "Place a call to a contact through the telephony integration (click to call).",
    parameters: { contactId: str("Contact id", true) },
    activity: "Placing the call",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      return `Call ${c.firstName} ${c.lastName}${c.phone ? ` on ${c.phone}` : ""}?`;
    },
    async run(user, a) {
      await callContact(user, need(a, "contactId"));
      return { summary: "The call is being placed." };
    },
  },
  {
    name: "sms_contact",
    kind: "write",
    description: "Send an SMS to a contact. Up to 480 characters.",
    parameters: { contactId: str("Contact id", true), message: str("The message", true) },
    activity: "Sending the SMS",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      const c = await contactAt(user, need(a, "contactId"));
      return `Send this SMS to ${c.firstName} ${c.lastName}: "${need(a, "message")}"?`;
    },
    async run(user, a) {
      await smsContact(user, need(a, "contactId"), { message: need(a, "message") });
      return { summary: "Sent the SMS." };
    },
  },
  {
    name: "sync_account_to_espf",
    kind: "write",
    description: "Push an account to the ESPF customer register.",
    parameters: { accountId: str("Account id", true) },
    activity: "Syncing the account",
    allowed: canDo("records.edit"),
    revalidate: ["/accounts"],
    async describe(user, a) {
      return `Sync ${await accountName(user, need(a, "accountId"))} to ESPF?`;
    },
    async run(user, a) {
      await syncAccountToEspf(user, need(a, "accountId"));
      return { summary: "Synced the account to ESPF." };
    },
  },
  {
    name: "test_integration",
    kind: "write",
    description: "Admin: send a test call to one integration and log the result.",
    parameters: { adapter: str("Integration", true, ADAPTER_NAMES) },
    activity: "Testing the integration",
    allowed: admin,
    revalidate: ["/settings"],
    async describe(_user, a) {
      return `Send a test call to the ${need(a, "adapter")} integration?`;
    },
    async run(user, a) {
      const r = await testAdapter(user, { adapter: need(a, "adapter") });
      return {
        summary: r.ok
          ? `The ${r.adapter} integration answered.`
          : `The ${r.adapter} integration failed: ${r.error}`,
      };
    },
  },
  // Admin
  {
    name: "set_marketing_consent",
    kind: "write",
    description: "Admin: record whether an account agreed to marketing messages.",
    parameters: { accountId: str("Account id", true), consent: bool("Agreed", true) },
    activity: "Recording consent",
    allowed: canDo("data.exportErase"),
    revalidate: ["/settings", "/accounts"],
    async describe(user, a) {
      return `Record that ${await accountName(user, need(a, "accountId"))} ${flag(a, "consent") ? "agreed to" : "declined"} marketing?`;
    },
    async run(user, a) {
      await setMarketingConsent(user, need(a, "accountId"), {
        consent: String(flag(a, "consent") === true),
      });
      return { summary: "Recorded the consent." };
    },
  },
  {
    name: "change_user",
    kind: "write",
    description: "Admin: change a user's role, or deactivate or reactivate them.",
    parameters: {
      userId: str("User id from list_users", true),
      role: str("New role", false, ROLES),
      active: bool("Active"),
    },
    activity: "Changing the user",
    allowed: admin,
    revalidate: ["/settings"],
    async describe(user, a) {
      const name = await userName(user, need(a, "userId"));
      const parts = [
        text(a, "role") && `make them ${titleCase(text(a, "role")!)}`,
        flag(a, "active") !== undefined &&
          (flag(a, "active") ? "reactivate them" : "deactivate them"),
      ].filter(Boolean);
      if (!parts.length) throw new AppError("VALIDATION", "Say what to change for the user.");
      return `${name}: ${parts.join(" and ")}?`;
    },
    async run(user, a) {
      const r = await changeUser(user, need(a, "userId"), {
        ...(text(a, "role") ? { role: text(a, "role") } : {}),
        ...(flag(a, "active") !== undefined ? { active: String(flag(a, "active")) } : {}),
      });
      return { summary: `${r.name} is now ${titleCase(r.role)}${r.active ? "" : ", inactive"}.` };
    },
  },
  {
    name: "invite_member",
    kind: "write",
    description: "Admin: invite someone by email to join with a role.",
    parameters: { email: str("Email", true), role: str("Role", true, ROLES) },
    activity: "Sending the invitation",
    allowed: admin,
    revalidate: ["/settings"],
    async describe(_user, a) {
      return `Invite ${need(a, "email")} as ${titleCase(need(a, "role"))}?`;
    },
    async run(user, a) {
      const r = await inviteMember(user, {
        email: need(a, "email"),
        role: need(a, "role"),
        teamId: "",
      });
      return { summary: `Invited ${r.email}.` };
    },
  },
  {
    name: "resend_invite",
    kind: "write",
    description: "Admin: send an invitation again. Get the id from list_users.",
    parameters: { inviteId: str("Invitation id", true) },
    activity: "Resending the invitation",
    allowed: admin,
    revalidate: ["/settings"],
    async describe() {
      return "Send this invitation again?";
    },
    async run(user, a) {
      const r = await resendInvite(user, need(a, "inviteId"));
      return { summary: `Sent the invitation to ${r.email} again.` };
    },
  },
  {
    name: "revoke_invite",
    kind: "write",
    description: "Admin: cancel an invitation. Get the id from list_users.",
    parameters: { inviteId: str("Invitation id", true) },
    activity: "Cancelling the invitation",
    allowed: admin,
    revalidate: ["/settings"],
    async describe() {
      return "Cancel this invitation?";
    },
    async run(user, a) {
      await revokeInvite(user, need(a, "inviteId"));
      return { summary: "Cancelled the invitation." };
    },
  },
  {
    name: "revoke_api_key",
    kind: "write",
    description: "Admin: revoke an API key. Get the id from list_users.",
    parameters: { keyId: str("API key id", true) },
    activity: "Revoking the key",
    allowed: admin,
    revalidate: ["/settings"],
    async describe() {
      return "Revoke this API key? Anything using it stops working.";
    },
    async run(user, a) {
      await revokeApiKey(user, need(a, "keyId"));
      return { summary: "Revoked the API key." };
    },
  },
  {
    name: "save_product",
    kind: "write",
    description: "Admin: add a product to the catalogue, or change one (by its code).",
    parameters: {
      code: str("Product code, 2 to 16 capitals, digits or _", true),
      name: str("Product name", true),
      category: str("Category, like Connectivity", true),
      listPrice: num("List price a year in the organisation's currency", true),
      existing: bool("True to change an existing product"),
    },
    activity: "Saving the product",
    allowed: admin,
    revalidate: ["/settings"],
    async describe(user, a) {
      const fmt = await formatterFor(user.organisationId);
      return `${flag(a, "existing") ? "Update" : "Add"} the product ${need(a, "code")}, ${need(a, "name")}, at ${fmt.moneyCompact(toMinorUnits(number(a, "listPrice") ?? 0, fmt.currency))} a year?`;
    },
    async run(user, a) {
      const input = {
        code: need(a, "code"),
        name: need(a, "name"),
        category: need(a, "category"),
        listPrice: String(number(a, "listPrice") ?? ""),
      };
      const p = flag(a, "existing")
        ? await updateProduct(user, input.code, input)
        : await createProduct(user, input);
      return { summary: `Saved ${p.name}.` };
    },
  },
];

function accountFields(f: NonNullable<Awaited<ReturnType<typeof getAccountEditFields>>>) {
  return {
    name: f.name,
    sector: f.sector,
    tier: f.tier,
    lifecycle: f.lifecycle,
    city: f.city ?? "",
    website: f.website ?? "",
    employees: f.employees === null ? "" : String(f.employees),
    sites: String(f.sites),
  };
}

function leadFields(l: NonNullable<Awaited<ReturnType<typeof getLead>>>) {
  return {
    company: l.company,
    contactName: l.contactName,
    email: l.email ?? "",
    phone: l.phone ?? "",
    sector: l.sector ?? "",
    source: l.source ?? "",
    status: l.status,
    notes: l.notes ?? "",
    ...(l.ownerId ? { ownerId: l.ownerId } : {}),
  };
}

/**
 * Left out on purpose (ADR-006): signing up, switching or creating an organisation, accepting
 * an invitation and password resets (they change who is signed in); onboarding (a one-time
 * wizard); signing a contract (the signer's single-use link, not a user action); CSV import
 * (needs a file); stage settings (an organisation-wide form best done on its screen); creating
 * a user (it sets a password, which must not pass through a model) and creating an API key (its
 * secret would); exporting and erasing an account's data (a download, and an irreversible erase).
 */
export const TOOLS: readonly ToolDef[] = [...READS, ...WRITES];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export const toolByName = (name: string): ToolDef | undefined => BY_NAME.get(name);

/** The catalog this user's Brutus gets: only the tools their role can use. */
export function catalogFor(user: SessionUser): ToolSpec[] {
  return TOOLS.filter((t) => t.allowed(user)).map((t) => ({
    name: t.name,
    kind: t.kind,
    description: t.description,
    parameters: t.parameters,
  }));
}
