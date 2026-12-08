import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  dashboardKpisFor,
  getKpiFigures,
  getOwnFigures,
  ownFigureOptions,
  saveDashboardKpis,
} from "./kpi-settings";

// E21-03: each organisation's own dashboard figures: saved by admins, audited, read for that
// organisation only, and computed from its own rows.
const TAG = `kp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2027-03-15T10:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
let church: TestOrg;
let firm: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let firmAdmin: SessionUser;

beforeAll(async () => {
  church = await createTestOrg(TAG);
  firm = await createTestOrg(`${TAG}f`);
  await db.organisation.update({ where: { id: church.id }, data: { industryPack: "church" } });
  admin = await church.user("admin", "ADMIN");
  manager = await church.user("mgr", "MANAGER");
  firmAdmin = await firm.user("admin", "ADMIN");
  // The church: two new people, one joined; a service with three check-ins; an overdue task.
  await church.db.lead.createMany({
    data: [
      {
        company: "-",
        contactName: "Ruth",
        sector: "RETAIL",
        status: "CONVERTED",
        createdAt: ago(3),
      },
      { company: "-", contactName: "John", sector: "RETAIL", status: "NEW", createdAt: ago(5) },
    ],
  });
  const account = await church.db.account.create({
    data: { name: "Banda", sector: "RETAIL", ownerId: admin.id },
  });
  const event = await church.db.event.create({
    data: { title: "Sunday service", kind: "Service", startsAt: ago(4), checkInToken: `${TAG}t` },
  });
  await church.db.eventAttendance.createMany({
    data: [1, 2, 3].map((i) => ({
      eventId: event.id,
      name: `Walk-in ${i}`,
      status: "ATTENDED" as const,
      checkedInAt: ago(4),
    })),
  });
  await church.db.task.create({
    data: { title: "Visit", dueAt: ago(1), ownerId: admin.id, accountId: account.id },
  });
  // The firm has leads of its own that must never count for the church.
  await firm.db.lead.create({
    data: { company: "Acme", contactName: "X", sector: "RETAIL", createdAt: ago(2) },
  });
}, 120_000);

afterAll(async () => {
  await church.remove();
  await firm.remove();
}, 60_000);

describe("dashboard figures per organisation (E21-03)", () => {
  it("a church starts on the people figures; a business on today's strip", async () => {
    expect(await dashboardKpisFor(church.id)).toEqual([
      "newLeads",
      "conversion",
      "wonThisMonth",
      "attendance",
      "overdueFollowUps",
    ]);
    expect(await dashboardKpisFor(firm.id)).toEqual([
      "arr",
      "pipeline",
      "forecast",
      "winRate",
      "cycle",
    ]);
  });

  it("computes each figure from this organisation's rows only", async () => {
    const f = await getKpiFigures(
      admin,
      ["newLeads", "conversion", "attendance", "overdueFollowUps"],
      NOW,
    );
    expect(f).toEqual({
      newLeads: 2,
      conversion: 0.5,
      attendance: { checkIns: 3, events: 1, perEvent: 3 },
      overdueFollowUps: 1,
    });
    expect((await getKpiFigures(firmAdmin, ["newLeads", "attendance"], NOW)).attendance).toEqual({
      checkIns: 0,
      events: 0,
      perEvent: null,
    });
  });

  it("an admin picks and orders them, audited; the list is checked", async () => {
    await saveDashboardKpis(admin, { kpis: ["attendance", "revenue"] });
    expect(await dashboardKpisFor(church.id)).toEqual(["attendance", "revenue"]);
    expect(await dashboardKpisFor(firm.id)).toHaveLength(5);
    expect(
      await church.db.auditLog.count({ where: { entity: "Organisation", action: "UPDATE" } }),
    ).toBeGreaterThan(0);
    await expect(saveDashboardKpis(admin, { kpis: ["made-up"] })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(saveDashboardKpis(admin, { kpis: [] })).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("only admins may change them", async () => {
    await expect(saveDashboardKpis(manager, { kpis: ["arr"] })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("figures from the organisation's own setup", () => {
  it("counts what is at its stage, in its group and open for its offering, in its words", async () => {
    await firm.db.product.create({
      data: { code: `${TAG}F`, name: "Fibre link", category: "Connectivity", listPrice: 100_00 },
    });
    const account = await firm.db.account.create({
      data: { name: "Acme", sector: "RETAIL", ownerId: firmAdmin.id },
    });
    const deal = (name: string, stage: string, productCodes: string[]) => ({
      name,
      stage,
      productCodes,
      accountId: account.id,
      ownerId: firmAdmin.id,
      amount: 1000,
      weightedValue: 500,
      closeDate: new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000),
    });
    await firm.db.opportunity.createMany({
      data: [
        deal("One", "PROPOSE", [`${TAG}F`]),
        deal("Two", "PROPOSE", []),
        deal("Three", "CLOSED_WON", [`${TAG}F`]),
      ],
    });
    const keys = ["stage:PROPOSE", "sector:RETAIL", `product:${TAG}F`, "stage:GONE", "arr"];
    const cards = await getOwnFigures(firmAdmin, keys);
    expect(cards.map((c) => [c.key, c.value])).toEqual([
      ["stage:PROPOSE", 2],
      ["sector:RETAIL", 1],
      [`product:${TAG}F`, 1],
    ]);
    expect(cards[2]!.label).toBe("Open opportunities for Fibre link");
    // Another organisation's rows never count.
    expect((await getOwnFigures(admin, ["stage:PROPOSE"]))[0]?.value ?? 0).toBe(0);
  });

  it("is offered in Settings, and saved beside the catalogue figures", async () => {
    const options = await ownFigureOptions(firm.id);
    expect(options.map((o) => o.key)).toEqual(
      expect.arrayContaining(["stage:PROPOSE", "sector:RETAIL", `product:${TAG}F`]),
    );
    expect(options.some((o) => o.key === "stage:CLOSED_WON")).toBe(false);
    await saveDashboardKpis(firmAdmin, { kpis: ["stage:PROPOSE", "arr"] });
    expect(await dashboardKpisFor(firm.id)).toEqual(["stage:PROPOSE", "arr"]);
  });
});
