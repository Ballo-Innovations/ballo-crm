import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ingestLead } from "./intake/handler";
import {
  assignLead,
  bulkLeads,
  changeOpportunityStage,
  convertLead,
  createOpportunity,
  logActivity,
  moveLead,
  saveStageSettings,
  undoLeadChanges,
  updateLead,
  updateOpportunity,
} from "./mutations";
import {
  getLead,
  getLeadListSummary,
  getOpportunity,
  getStageSettings,
  listAccountOptions,
  listBoard,
  listLeadBoard,
  listLeads,
} from "./queries";
import { DEFAULT_STAGE_CONFIG, parseBoardParams, parseLeadListParams } from "./service";
import type { StageRow } from "./types";

// ADR-005: one organisation never sees or changes another's leads and deals. Two organisations
// hold the same kind of data; the user of A is an ADMIN, so no role filter is what hides B's rows.
const TAG = `pi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const AT = new Date("2026-12-01T08:30:00.000Z");
const SHARED_EMAIL = `ruth@${TAG}-shared.zm`;

type World = {
  org: TestOrg;
  admin: SessionUser;
  accountId: string;
  contactId: string;
  oppId: string;
  leadId: string;
};
let a: World;
let b: World;

async function world(suffix: string): Promise<World> {
  const org = await createTestOrg(`${TAG}${suffix}`);
  const admin = await org.user("admin", "ADMIN");
  const account = await org.db.account.create({
    data: {
      name: `${TAG} Kafue Foods`,
      sector: "RETAIL",
      ownerId: admin.id,
      website: `https://www.${TAG}-${suffix}-foods.zm`,
    },
  });
  const contact = await org.db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Mary",
      lastName: "Zulu",
      email: `mary@${TAG}-${suffix}-foods.zm`,
    },
  });
  const opp = await org.db.opportunity.create({
    data: {
      name: `${TAG} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31"),
      lastActivityAt: new Date("2026-01-01T00:00:00Z"),
    },
  });
  const lead = await org.db.lead.create({
    data: {
      company: `${TAG} Mwezi Fibre`,
      contactName: "Ruth Phiri",
      email: SHARED_EMAIL,
      sector: "RETAIL",
      status: "QUALIFIED",
      channel: "EMAIL",
      channelRef: `${TAG}-msg-1`,
    },
  });
  return {
    org,
    admin,
    accountId: account.id,
    contactId: contact.id,
    oppId: opp.id,
    leadId: lead.id,
  };
}

/** Everything B holds, read on the platform client by organisation, to compare before and after. */
async function snapshot(organisationId: string) {
  const where = { organisationId };
  const orderBy = { id: "asc" } as const;
  return {
    leads: await db.lead.findMany({ where, orderBy }),
    opportunities: await db.opportunity.findMany({ where, orderBy }),
    accounts: await db.account.findMany({ where, orderBy }),
    contacts: await db.contact.findMany({ where, orderBy }),
    events: await db.engagementEvent.findMany({ where, orderBy }),
    audit: await db.auditLog.count({ where }),
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

const leadInput = {
  company: `${TAG} Taken over`,
  contactName: "Someone Else",
  email: "",
  phone: "",
  sector: "RETAIL",
  source: "",
  status: "DISQUALIFIED",
  notes: "",
};
const dealInput = (accountId: string) => ({
  accountId,
  name: `${TAG} Taken over`,
  amount: "5",
  closeDate: "2027-03-31",
  productCodes: "",
  competitorPresent: "false",
  budgetConfirmed: "false",
});

let before: Awaited<ReturnType<typeof snapshot>>;

beforeAll(async () => {
  a = await world("a");
  b = await world("b");
  before = await snapshot(b.org.id);
});

afterAll(async () => {
  await a?.org.remove();
  await b?.org.remove();
});

describe("pipeline queries across organisations", () => {
  it("lists only the caller's organisation's leads", async () => {
    const r = await listLeads(a.admin, parseLeadListParams({ q: TAG }));
    expect(r.rows.map((x) => x.id)).toEqual([a.leadId]);
    expect(r).toMatchObject({ total: 1, grandTotal: 1 });
  });

  it("shows only the caller's organisation's deals and owners on the board", async () => {
    const r = await listBoard(a.admin, parseBoardParams({ q: TAG }));
    expect(r.cards.map((c) => c.id)).toEqual([a.oppId]);
    expect(r.grandTotal).toBe(1);
    expect(r.owners.map((o) => o.id)).toEqual([a.admin.id]);
  });

  it("offers only the caller's organisation's accounts for a new deal", async () => {
    expect((await listAccountOptions(a.admin)).map((x) => x.id)).toEqual([a.accountId]);
  });

  it("counts and shows only the caller's organisation's leads in the tabs, reply strip and status board", async () => {
    const summary = await getLeadListSummary(a.admin, parseLeadListParams({ q: TAG }));
    expect(summary.tabs).toMatchObject({ ALL: 1, QUALIFIED: 1 });
    expect(summary.reply.waiting).toBe(0);
    const board = await listLeadBoard(a.admin, parseLeadListParams({ q: TAG }), { reviews: true });
    expect(board.columns.flatMap((c) => c.rows.map((r) => r.id))).toEqual([a.leadId]);
    expect(board.grandTotal).toBe(1);
  });

  it("answers null for another organisation's lead or deal by id", async () => {
    expect(await getLead(a.admin, b.leadId)).toBeNull();
    expect(await getOpportunity(a.admin, b.oppId)).toBeNull();
    // and the same ids are there for their own organisation
    expect(await getLead(b.admin, b.leadId)).not.toBeNull();
    expect(await getOpportunity(b.admin, b.oppId)).not.toBeNull();
  });
});

describe("pipeline writes across organisations", () => {
  it("answers NOT_FOUND when changing another organisation's lead", async () => {
    expect(await code(updateLead(a.admin, b.leadId, leadInput))).toBe("NOT_FOUND");
    expect(
      await code(
        convertLead(a.admin, b.leadId, {
          accountId: "",
          sector: "RETAIL",
          name: `${TAG} Taken over`,
          amount: "5",
          closeDate: "2027-03-31",
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("answers NOT_FOUND for a quick change to another organisation's lead, and skips it in bulk and undo", async () => {
    expect(await code(moveLead(a.admin, b.leadId, { status: "CONTACTED" }))).toBe("NOT_FOUND");
    expect(await code(assignLead(a.admin, b.leadId, { ownerId: a.admin.id }))).toBe("NOT_FOUND");
    expect(await bulkLeads(a.admin, { ids: [b.leadId], action: "assign_me" })).toEqual({
      changed: [],
      unchanged: 0,
      skipped: 1,
    });
    expect(await undoLeadChanges(a.admin, { ids: [b.leadId] })).toEqual({ undone: [] });
  });

  it("answers NOT_FOUND when changing another organisation's deal", async () => {
    expect(await code(updateOpportunity(a.admin, b.oppId, dealInput(a.accountId)))).toBe(
      "NOT_FOUND",
    );
    expect(await code(changeOpportunityStage(a.admin, b.oppId, { stage: "CLOSED_WON" }))).toBe(
      "NOT_FOUND",
    );
    expect(await code(logActivity(a.admin, b.oppId, { type: "NOTE", title: "x" }))).toBe(
      "NOT_FOUND",
    );
  });

  it("does not attach the caller's own records to another organisation's account or contact", async () => {
    expect(await code(createOpportunity(a.admin, dealInput(b.accountId)))).toBe("NOT_FOUND");
    expect(await code(updateOpportunity(a.admin, a.oppId, dealInput(b.accountId)))).toBe(
      "NOT_FOUND",
    );
    expect(
      await code(
        convertLead(a.admin, a.leadId, {
          accountId: b.accountId,
          sector: "",
          name: `${TAG} Taken over`,
          amount: "5",
          closeDate: "2027-03-31",
        }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        logActivity(a.admin, a.oppId, { type: "NOTE", title: "x", contactId: b.contactId }),
      ),
    ).toBe("VALIDATION");
  });
});

describe("stages across organisations (E12-17, E12-18)", () => {
  const standard = (): StageRow[] => DEFAULT_STAGE_CONFIG.map((s) => ({ ...s }));

  it("counts only the caller's organisation's deals", async () => {
    const mine = await getStageSettings(a.admin);
    expect(mine.openDealTotal).toBe(await a.org.db.opportunity.count());
    expect(mine.deals.QUALIFY).toBe(1);
    expect((await getStageSettings(b.admin)).openDealTotal).toBe(1);
  });

  it("saves for the caller's organisation only, and another's deals do not hold a stage", async () => {
    // Both organisations have a deal in Qualify. A moves its own on, removes Qualify and adds a
    // stage of its own: B's deal in its own Qualify must not block it, and B keeps its stages.
    await changeOpportunityStage(a.admin, a.oppId, { stage: "NEGOTIATE" });
    const rows = standard().filter((s) => s.stage !== "QUALIFY");
    rows.unshift({ stage: null, name: "A only", probability: 0.05 });
    await saveStageSettings(a.admin, rows);
    expect((await getStageSettings(a.admin)).stages[0]).toMatchObject({
      stage: "A_ONLY",
      name: "A only",
    });
    const theirs = await getStageSettings(b.admin);
    expect(theirs.customised).toBe(false);
    expect(theirs.stages).toEqual(DEFAULT_STAGE_CONFIG);
    expect(theirs.deals.QUALIFY).toBe(1);
    expect(
      await db.pipelineStage.count({ where: { organisationId: b.org.id, key: "A_ONLY" } }),
    ).toBe(0);
  });

  it("a deal cannot use another organisation's stage, by the app or by the database", async () => {
    expect(await code(changeOpportunityStage(b.admin, b.oppId, { stage: "A_ONLY" }))).toBe(
      "VALIDATION",
    );
    await expect(
      b.org.db.opportunity.update({ where: { id: b.oppId }, data: { stage: "A_ONLY" } }),
    ).rejects.toThrow();
  });

  it("saving cannot touch another organisation's stage by naming its key", async () => {
    const rows = standard();
    rows.splice(1, 0, { stage: "A_ONLY", name: "Taken", probability: 0.15 });
    expect(await code(saveStageSettings(b.admin, rows))).toBe("CONFLICT");
    expect(
      await db.pipelineStage.findFirst({
        where: { organisationId: a.org.id, key: "A_ONLY" },
        select: { name: true },
      }),
    ).toEqual({ name: "A only" });
  });
});

describe("lead intake across organisations", () => {
  it("does not treat another organisation's channel reference as a duplicate", async () => {
    const org = await createTestOrg(`${TAG}c`);
    try {
      const out = await ingestLead(
        { channel: "EMAIL", channelRef: `${TAG}-msg-1`, from: `new@${TAG}-c.zm` },
        { actor: null, organisationId: org.id, now: AT },
      );
      expect(out.kind).toBe("CREATED");
      expect(await org.db.lead.count()).toBe(1);
    } finally {
      await org.remove();
    }
  });

  it("does not add to another organisation's open lead from the same person", async () => {
    const org = await createTestOrg(`${TAG}d`);
    try {
      const out = await ingestLead(
        { channel: "WEB_FORM", company: `${TAG} Solar`, email: SHARED_EMAIL, message: "Hello" },
        { actor: null, organisationId: org.id, now: AT },
      );
      expect(out.kind).toBe("CREATED");
      expect(out.kind === "CREATED" && out.leadId).not.toBe(b.leadId);
    } finally {
      await org.remove();
    }
  });

  it("does not log on another organisation's contact, or hand the lead to its account owner", async () => {
    const out = await ingestLead(
      { channel: "WEB_FORM", company: `${TAG} Anything`, email: `MARY@${TAG}-b-foods.zm` },
      { actor: null, organisationId: a.org.id, now: AT },
    );
    expect(out.kind).toBe("CREATED");
    const lead = await a.org.db.lead.findUniqueOrThrow({
      where: { id: out.kind === "CREATED" ? out.leadId : "" },
    });
    expect(lead.ownerId).toBeNull();
  });
});

describe("after all of that", () => {
  it("the other organisation's rows are unchanged", async () => {
    expect(await snapshot(b.org.id)).toEqual(before);
  });
});
