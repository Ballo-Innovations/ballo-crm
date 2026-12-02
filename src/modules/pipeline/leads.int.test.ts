import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { createLead, updateLead } from "./mutations";
import { getLead, listLeads } from "./queries";
import { parseLeadListParams } from "./service";

// E1-01 against a real database: builds its own users and leads (CI's database is empty)
// under a unique tag, and removes them afterwards.
const TAG = `ld${Date.now().toString(36)}`;
const userIds: string[] = [];
let rep: SessionUser;
let teammate: SessionUser;
let otherTeam: SessionUser;
let manager: SessionUser;
let marketing: SessionUser;

const input = (over: Record<string, string> = {}) => ({
  company: `${TAG} Kafue Valley Foods`,
  contactName: "Ruth Phiri",
  email: "ruth@kafuevalley.example",
  phone: "097 712 3456",
  sector: "RETAIL",
  source: "Website",
  status: "NEW",
  notes: "",
  ...over,
});
const list = (user: SessionUser, raw: Record<string, string> = {}) =>
  listLeads(user, parseLeadListParams({ ...raw, q: raw.q ? `${TAG} ${raw.q}` : TAG }));

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"], teamId: string | null) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${s}@test.local`, name: `User ${s}`, password: "x", role, teamId },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "REP", `${TAG}-a`);
  teammate = await mk("mate", "REP", `${TAG}-a`);
  otherTeam = await mk("other", "REP", `${TAG}-b`);
  manager = await mk("mgr", "MANAGER", null);
  marketing = await mk("mkt", "MARKETING", null);
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("createLead", () => {
  it("creates a lead owned by the rep who adds it, and audits it", async () => {
    const lead = await createLead(rep, input());
    expect(lead).toMatchObject({ status: "NEW", ownerId: rep.id, phone: "+260977123456" });
    const audit = await db.auditLog.findFirst({
      where: { entity: "Lead", entityId: lead.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
    expect(audit?.after).toMatchObject({ company: `${TAG} Kafue Valley Foods` });
  });

  it("rejects bad input with field messages", async () => {
    const err = await caught(createLead(rep, input({ company: "" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.company).toBe("Enter the company name.");
  });

  it("stops roles that cannot edit records", async () => {
    expect((await caught(createLead(marketing, input()))).code).toBe("FORBIDDEN");
  });
});

describe("updateLead", () => {
  it("changes the status and audits only what changed", async () => {
    const lead = await createLead(rep, input({ company: `${TAG} Mwezi Fibre` }));
    const updated = await updateLead(
      rep,
      lead.id,
      input({ company: `${TAG} Mwezi Fibre`, status: "QUALIFIED" }),
    );
    expect(updated.status).toBe("QUALIFIED");
    const audit = await db.auditLog.findFirst({
      where: { entity: "Lead", entityId: lead.id, action: "UPDATE" },
    });
    expect(audit?.before).toEqual({ status: "NEW" });
    expect(audit?.after).toEqual({ status: "QUALIFIED" });
  });

  it("lets a teammate see but not change another rep's lead", async () => {
    const lead = await createLead(rep, input({ company: `${TAG} Copperbelt Haulage` }));
    expect(await getLead(teammate, lead.id)).not.toBeNull();
    expect((await caught(updateLead(teammate, lead.id, input()))).code).toBe("FORBIDDEN");
  });

  it("hides another team's leads entirely", async () => {
    const lead = await createLead(rep, input({ company: `${TAG} Lusaka Medical Trust` }));
    expect(await getLead(otherTeam, lead.id)).toBeNull();
    expect((await caught(updateLead(otherTeam, lead.id, input()))).code).toBe("NOT_FOUND");
  });

  it("lets a manager change any lead", async () => {
    const lead = await createLead(rep, input({ company: `${TAG} Kalulu Retail` }));
    const updated = await updateLead(
      manager,
      lead.id,
      input({ company: `${TAG} Kalulu Retail`, status: "DISQUALIFIED" }),
    );
    expect(updated.status).toBe("DISQUALIFIED");
  });
});

describe("listLeads", () => {
  it("searches company, contact and email, ignoring case", async () => {
    await createLead(
      rep,
      input({
        company: `${TAG} Zambezi Grain`,
        contactName: "Chanda Mumba",
        email: "chanda@grain.example",
      }),
    );
    expect((await list(manager, { q: "zambezi grain" })).rows.map((r) => r.company)).toEqual([
      `${TAG} Zambezi Grain`,
    ]);
    expect((await list(manager, { q: "mumba" })).total).toBe(1);
    expect((await list(manager, { q: "grain.example" })).total).toBe(1);
  });

  it("filters by status", async () => {
    const r = await list(manager, { status: "QUALIFIED" });
    expect(r.rows.every((x) => x.status === "QUALIFIED")).toBe(true);
    expect(r.total).toBeGreaterThan(0);
  });

  it("shows newest first", async () => {
    const r = await list(manager);
    const times = r.rows.map((x) => x.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("shows a rep their team's leads and the unassigned pool, not other teams'", async () => {
    await db.lead.create({ data: { company: `${TAG} Unassigned Pool Co`, contactName: "Pat" } });
    const other = await createLead(otherTeam, input({ company: `${TAG} Other Team Co` }));
    const seen = (await list(teammate)).rows.map((r) => r.company);
    expect(seen).toContain(`${TAG} Unassigned Pool Co`);
    expect(seen).toContain(`${TAG} Kafue Valley Foods`);
    expect(seen).not.toContain(`${TAG} Other Team Co`);
    expect((await list(manager)).rows.map((r) => r.id)).toContain(other.id);
  });
});

// First-run audit: a manager's lead went to the pool and nothing could assign it.
describe("assigning a lead's owner", () => {
  it("lets a manager create a lead for a rep, and reassign it back to the pool", async () => {
    const lead = await createLead(
      manager,
      input({ company: `${TAG} Assigned Co`, ownerId: rep.id }),
    );
    expect(lead.ownerId).toBe(rep.id);
    const back = await updateLead(
      manager,
      lead.id,
      input({ company: `${TAG} Assigned Co`, ownerId: "" }),
    );
    expect(back.ownerId).toBeNull();
  });

  it("ignores an owner a rep sends: the rep's lead stays theirs", async () => {
    const lead = await createLead(
      rep,
      input({ company: `${TAG} Rep Keeps`, ownerId: teammate.id }),
    );
    expect(lead.ownerId).toBe(rep.id);
  });

  it("refuses an owner who is not an active user", async () => {
    const gone = await db.user.create({
      data: {
        email: `${TAG}-gone@test.local`,
        name: "Gone",
        password: "x",
        role: "REP",
        active: false,
      },
    });
    userIds.push(gone.id);
    const err = await caught(
      createLead(manager, input({ company: `${TAG} Nobody`, ownerId: gone.id })),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.ownerId).toBeTruthy();
  });
});
