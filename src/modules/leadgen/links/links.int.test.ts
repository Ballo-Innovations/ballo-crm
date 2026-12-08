import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createRateLimiter } from "@/modules/pipeline/intake/service";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { publicIntakeLink, submitReferral } from "./handler";
import { createIntakeLink, setIntakeLinkActive } from "./mutations";
import { listIntakeLinks, listPartnerNames } from "./queries";
import { hashLinkToken } from "./service";

// E13-19 against a real database: a manager's referral link, the partner's public submit, the
// link turned off or expired, the partner filter and the partner list with its counts.
const TAG = `ref${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-08T10:00:00.000Z");
const PARTNER = `${TAG} Copperbelt Agents`;

let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let admin: SessionUser;
let token: string;
let linkId: string;

const open = () => createRateLimiter({ limit: 1000, windowMs: 60_000 });
const referral = (n: string, extra: Record<string, string> = {}) => ({
  company: `${TAG} Company ${n}`,
  contactName: `Contact ${n}`,
  email: `${TAG}-${n}@example.zm`,
  note: "Needs fibre",
  ...extra,
});

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  manager = await org.user("manager", "MANAGER");
  rep = await org.user("rep", "REP");
  const created = await createIntakeLink(manager, {
    kind: "PARTNER",
    label: PARTNER,
    ownerId: rep.id,
  });
  token = created.token;
  linkId = created.id;
});

afterAll(async () => {
  await org?.remove();
  await db.$disconnect();
});

describe("creating a referral link (E13-19)", () => {
  it("stores only the token's hash, shows the token once, and is audited", async () => {
    expect(token).toMatch(/^bl_/);
    const row = await org.db.intakeLink.findUniqueOrThrow({ where: { id: linkId } });
    expect(row.tokenHash).toBe(hashLinkToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ kind: "PARTNER", label: PARTNER, ownerId: rep.id, active: true });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "IntakeLink", entityId: linkId, action: "CREATE" },
    });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it("is for managers and admins only, and refuses a bad name or an outside owner", async () => {
    await expect(createIntakeLink(rep, { kind: "PARTNER", label: "X" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(createIntakeLink(admin, { kind: "PARTNER", label: "" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(
      createIntakeLink(admin, { kind: "PARTNER", label: "Y", ownerId: "not-a-member" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("the partner's public form (E13-19)", () => {
  it("shows the organisation's name for an open link and nothing for an unknown one", async () => {
    expect(await publicIntakeLink(token, AT)).toMatchObject({ state: "OPEN", label: PARTNER });
    expect(await publicIntakeLink("bl_" + "x".repeat(43), AT)).toEqual({ state: "UNKNOWN" });
  });

  it("creates a REFERRAL lead with the partner as campaign, and only a thank you", async () => {
    const res = await submitReferral(referral("1"), {
      token,
      clientKey: "a",
      now: AT,
      limiter: open(),
    });
    expect(res).toEqual({ ok: true });
    const lead = await org.db.lead.findFirstOrThrow({ where: { email: `${TAG}-1@example.zm` } });
    expect(lead).toMatchObject({
      channel: "REFERRAL",
      sourceKey: "referral",
      campaign: PARTNER,
      company: `${TAG} Company 1`,
    });
    expect(
      await org.db.auditLog.count({
        where: { entity: "Lead", entityId: lead.id, action: "CREATE" },
      }),
    ).toBe(1);
  });

  it("says nothing more for a company that is already a contact", async () => {
    const account = await org.db.account.create({
      data: { name: `${TAG} Known Ltd`, sector: "RETAIL", ownerId: admin.id },
    });
    await org.db.contact.create({
      data: {
        accountId: account.id,
        firstName: "Known",
        lastName: "Person",
        email: `${TAG}-known@example.zm`,
      },
    });
    const res = await submitReferral(referral("known", { email: `${TAG}-known@example.zm` }), {
      token,
      clientKey: "a",
      now: AT,
      limiter: open(),
    });
    expect(res).toEqual({ ok: true });
  });

  it("saves nothing without an email or phone, and names the field", async () => {
    const before = await org.db.lead.count();
    const res = await submitReferral(
      { company: `${TAG} No Contact`, contactName: "Nobody" },
      { token, clientKey: "a", now: AT, limiter: open() },
    );
    expect(res).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fields: { email: expect.any(String) },
    });
    expect(await org.db.lead.count()).toBe(before);
  });

  it("thanks a bot that filled the honeypot and saves nothing", async () => {
    const before = await org.db.lead.count();
    const res = await submitReferral(referral("bot", { website: "spam.example" }), {
      token,
      clientKey: "a",
      now: AT,
      limiter: open(),
    });
    expect(res).toEqual({ ok: true });
    expect(await org.db.lead.count()).toBe(before);
  });

  it("rate-limits a caller as the enquiry form does", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    await submitReferral(referral("r1"), { token, clientKey: "rl", now: AT, limiter });
    const res = await submitReferral(referral("r2"), { token, clientKey: "rl", now: AT, limiter });
    expect(res).toMatchObject({ ok: false, code: "RATE_LIMITED" });
  });

  it("refuses an unknown token", async () => {
    const res = await submitReferral(referral("u"), {
      token: "bl_" + "y".repeat(43),
      clientKey: "a",
      now: AT,
      limiter: open(),
    });
    expect(res).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("a link that is off or expired (E13-19)", () => {
  it("shows a plain message and creates nothing when turned off, and works again when on", async () => {
    await setIntakeLinkActive(manager, { id: linkId, active: false });
    expect(await publicIntakeLink(token, AT)).toMatchObject({ state: "OFF" });
    const before = await org.db.lead.count();
    const res = await submitReferral(referral("off"), {
      token,
      clientKey: "a",
      now: AT,
      limiter: open(),
    });
    expect(res).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await org.db.lead.count()).toBe(before);
    expect(
      await org.db.auditLog.count({
        where: { entity: "IntakeLink", entityId: linkId, action: "UPDATE" },
      }),
    ).toBe(1);
    await setIntakeLinkActive(manager, { id: linkId, active: true });
    expect(await publicIntakeLink(token, AT)).toMatchObject({ state: "OPEN" });
  });

  it("refuses an expired link", async () => {
    const expired = await createIntakeLink(manager, {
      kind: "PARTNER",
      label: `${TAG} Old Partner`,
      expiresOn: "2026-12-01",
    });
    expect(await publicIntakeLink(expired.token, AT)).toMatchObject({ state: "EXPIRED" });
    const res = await submitReferral(referral("exp"), {
      token: expired.token,
      clientKey: "a",
      now: AT,
      limiter: open(),
    });
    expect(res).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("lets only a manager or admin turn a link off", async () => {
    await expect(setIntakeLinkActive(rep, { id: linkId, active: false })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("partners on /leads and in Settings (E13-19)", () => {
  it("filters /leads by partner", async () => {
    const { rows } = await listLeads(
      admin,
      parseLeadListParams({ partner: PARTNER, pageSize: "100" }),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.channel === "REFERRAL")).toBe(true);
    const none = await listLeads(admin, parseLeadListParams({ partner: `${TAG} Nobody` }));
    expect(none.rows).toHaveLength(0);
  });

  it("lists each partner with its referrals and conversions", async () => {
    const lead = await org.db.lead.findFirstOrThrow({ where: { email: `${TAG}-1@example.zm` } });
    await org.db.lead.update({ where: { id: lead.id }, data: { status: "CONVERTED" } });
    const rows = await listIntakeLinks(manager, ["PARTNER"], AT);
    const row = rows.find((r) => r.id === linkId)!;
    expect(row.leads).toBeGreaterThanOrEqual(2);
    expect(row.conversions).toBe(1);
    expect(row.ownerName).not.toBeNull();
    expect(await listPartnerNames(rep)).toContain(PARTNER);
    await expect(listIntakeLinks(rep, ["PARTNER"])).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
