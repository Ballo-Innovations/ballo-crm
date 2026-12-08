// E13-18: the assign step on a real database, through ingestLead. Rules table, first match
// wins: account owner, sending rep, region and sector rules (the organisation's territories),
// else unassigned as in E9-09; only active members of the organisation are ever chosen; the
// first-response deadline is in business hours of the organisation's time zone; a lead past it
// raises one insight and keeps its owner.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import type { IntakeOutcome } from "@/modules/pipeline/intake/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { OVERDUE_INSIGHT_TYPE } from "./routing";
import { raiseOverdueInsights } from "./routing-store";

const TAG = `asg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
// Monday 7 Dec 2026, 10:00 in Lusaka (UTC+2).
const AT = new Date("2026-12-07T08:00:00.000Z");
const idOf = (out: IntakeOutcome) => ("leadId" in out ? out.leadId : "");

let org: TestOrg;
let owner: SessionUser;
let rep: SessionUser;
let mining: SessionUser;
let gone: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "MANAGER");
  rep = await org.user("rep", "REP");
  mining = await org.user("mining", "REP");
  gone = await org.user("gone", "REP");
  await db.membership.updateMany({
    where: { userId: gone.id, organisationId: org.id },
    data: { active: false },
  });
  const team = await org.db.team.create({ data: { name: `${TAG} Copperbelt` } });
  await org.db.teamMember.create({ data: { teamId: team.id, userId: gone.id } });
  await org.db.teamMember.create({ data: { teamId: team.id, userId: mining.id } });
  await org.db.territory.create({
    data: { name: `${TAG} Mining`, sectors: ["MINING"], regions: [], teamId: team.id },
  });
  await org.db.account.create({
    data: {
      name: `${TAG} Kafue Foods`,
      sector: "RETAIL",
      ownerId: owner.id,
      website: `https://www.${TAG}-foods.zm`,
    },
  });
});

afterAll(() => org.remove());

const lead = async (out: IntakeOutcome) =>
  org.db.lead.findUniqueOrThrow({ where: { id: idOf(out) } });

describe("the assign step", () => {
  it("gives a lead on an account to the account's owner, with assignedAt and slaDueAt", async () => {
    const out = await ingestLead(
      { channel: "EMAIL", from: `ruth@${TAG}-foods.zm`, message: "Quote please" },
      { actor: rep, now: AT },
    );
    const l = await lead(out);
    expect(l.ownerId).toBe(owner.id);
    expect(l.assignedAt?.toISOString()).toBe(AT.toISOString());
    // 4 business hours from 10:00 Monday in Lusaka: 14:00 local.
    expect(l.slaDueAt?.toISOString()).toBe("2026-12-07T12:00:00.000Z");
  });

  it("gives it to the sending rep when it is on no account", async () => {
    const out = await ingestLead(
      { channel: "API", company: `${TAG} Solar`, email: `p@${TAG}-solar.zm`, sector: "MINING" },
      { actor: rep, now: AT },
    );
    expect((await lead(out)).ownerId).toBe(rep.id);
  });

  it("uses the territory's team for its sector, skipping the inactive member", async () => {
    const out = await ingestLead(
      { channel: "WEB_FORM", company: `${TAG} Mine`, email: `m@${TAG}-mine.zm`, sector: "MINING" },
      { actor: null, organisationId: org.id, now: AT },
    );
    expect((await lead(out)).ownerId).toBe(mining.id);
  });

  it("leaves a lead no rule matches unassigned, as E9-09 did", async () => {
    const out = await ingestLead(
      { channel: "WEB_FORM", company: `${TAG} Bank`, email: `b@${TAG}-bank.zm`, sector: "BANKING" },
      { actor: null, organisationId: org.id, now: AT },
    );
    const l = await lead(out);
    expect(l.ownerId).toBeNull();
    expect(l.assignedAt).toBeNull();
    expect(l.slaDueAt).not.toBeNull();
  });

  it("raises one insight for an overdue lead, once, and does not reassign it", async () => {
    const out = await ingestLead(
      { channel: "WEB_FORM", company: `${TAG} Late`, email: `l@${TAG}-late.zm`, sector: "MINING" },
      { actor: null, organisationId: org.id, now: AT },
    );
    const before = await lead(out);
    const later = new Date("2026-12-08T08:00:00.000Z");
    expect(await raiseOverdueInsights(org.id, org.db, later)).toBeGreaterThan(0);
    await raiseOverdueInsights(org.id, org.db, later);
    const insights = await org.db.insight.findMany({
      where: { type: OVERDUE_INSIGHT_TYPE, linkHref: `/leads?open=${before.id}` },
    });
    expect(insights).toHaveLength(1);
    expect(insights[0]!.title).toContain(`${TAG} Late`);
    // Once, even after the nightly refresh removes the insight from the feed.
    await org.db.insight.deleteMany({ where: { id: insights[0]!.id } });
    await raiseOverdueInsights(org.id, org.db, later);
    expect(
      await org.db.insight.count({
        where: { type: OVERDUE_INSIGHT_TYPE, linkHref: `/leads?open=${before.id}` },
      }),
    ).toBe(0);
    expect((await lead(out)).ownerId).toBe(before.ownerId);
  });

  it("starts no clock for a contacted lead", async () => {
    const out = await ingestLead(
      { channel: "WEB_FORM", company: `${TAG} Done`, email: `d@${TAG}-done.zm` },
      { actor: null, organisationId: org.id, now: AT },
    );
    await org.db.lead.update({ where: { id: idOf(out) }, data: { status: "CONTACTED" } });
    await raiseOverdueInsights(org.id, org.db, new Date("2026-12-20T08:00:00.000Z"));
    expect(await org.db.insight.count({ where: { linkHref: `/leads?open=${idOf(out)}` } })).toBe(0);
  });
});
