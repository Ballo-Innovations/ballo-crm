import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";
import { updateAccount } from "@/modules/accounts/mutations";
import { listAccounts } from "@/modules/accounts/queries";
import { parseListParams } from "@/modules/accounts/service";
import { getSectorDrilldown, getVsi } from "@/modules/dashboards/queries";
import { createLead } from "@/modules/pipeline/mutations";

import { applyProposedSectors, saveSectors } from "./mutations";
import { getSectorSettings, getSectors } from "./queries";
import { DEFAULT_SECTORS, type SectorSetting } from "./types";

// E12-15: each organisation has its own list of sectors, starting from the standard eight.
// Renaming keeps every record, a sector in use cannot be deleted, archived sectors are not
// offered, and one organisation never sees or touches another's list.
const TAG = `sec${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let repA: SessionUser;
let adminB: SessionUser;
let accountId: string;

const caught = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err as AppError;
  }
  throw new Error("expected the call to fail");
};

type Row = { key: string | null; name: string; archived: boolean };
const rows = (list: SectorSetting[]): Row[] =>
  list.map(({ key, name, archived }) => ({ key, name, archived }));

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("admin", "ADMIN");
  repA = await a.user("rep", "REP", "team-a");
  adminB = await b.user("admin", "ADMIN");
  const account = await a.db.account.create({
    data: { name: `${TAG} Copperbelt Mills`, sector: "MINING", ownerId: adminA.id },
  });
  accountId = account.id;
  await a.db.lead.create({
    data: { company: `${TAG} Lead`, contactName: "Ruth", sector: "BANKING" },
  });
});

afterAll(async () => {
  await a?.remove();
  await b?.remove();
});

describe("every organisation starts with the standard list", () => {
  it("is written when the organisation is created, in order", async () => {
    expect((await getSectors(adminB)).map((s) => [s.key, s.name])).toEqual(
      DEFAULT_SECTORS.map((s) => [s.key, s.name]),
    );
  });
});

describe("Settings, Sectors", () => {
  it("is for admins only", async () => {
    expect((await caught(getSectorSettings(repA))).code).toBe("FORBIDDEN");
    expect((await caught(saveSectors(repA, []))).code).toBe("FORBIDDEN");
  });

  it("shows how many accounts and leads use each sector", async () => {
    const list = await getSectorSettings(adminA);
    expect(list.find((s) => s.key === "MINING")).toMatchObject({ accounts: 1, leads: 0 });
    expect(list.find((s) => s.key === "BANKING")).toMatchObject({ accounts: 0, leads: 1 });
  });

  it("renames, reorders and adds, keeping every record on its sector, and audits it", async () => {
    const before = await getSectorSettings(adminA);
    const next = rows(before).map((s) =>
      s.key === "MINING" ? { ...s, name: "Mining & quarrying" } : s,
    );
    next.unshift({ key: null, name: "Agriculture", archived: false });
    const saved = await saveSectors(adminA, next);

    expect(saved[0]).toMatchObject({ key: "AGRICULTURE", name: "Agriculture" });
    expect(saved.find((s) => s.key === "MINING")?.name).toBe("Mining & quarrying");
    const account = await a.db.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.sector).toBe("MINING");
    // The list shows the new name for the same account.
    const list = await listAccounts(
      adminA,
      parseListParams(
        { q: TAG },
        saved.map((s) => s.key),
      ),
    );
    expect(list.rows[0]?.sectorName).toBe("Mining & quarrying");

    const audit = await a.db.auditLog.findFirst({
      where: { entity: "SectorOption", action: "UPDATE" },
      orderBy: { at: "desc" },
    });
    expect(audit).not.toBeNull();
  });

  it("deletes a sector nothing uses when it is left out", async () => {
    const before = await getSectorSettings(adminA);
    await saveSectors(
      adminA,
      rows(before).filter((s) => s.key !== "NGO"),
    );
    expect((await getSectors(adminA)).some((s) => s.key === "NGO")).toBe(false);
  });

  it("refuses to delete a sector in use, and changes nothing", async () => {
    const before = await getSectorSettings(adminA);
    const err = await caught(
      saveSectors(
        adminA,
        rows(before).filter((s) => s.key !== "MINING"),
      ),
    );
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toContain("Mining & quarrying is used by 1 account");
    expect(await getSectorSettings(adminA)).toEqual(before);
  });

  it("the database refuses it too, whatever the caller", async () => {
    await expect(a.db.sectorOption.deleteMany({ where: { key: "MINING" } })).rejects.toThrow();
  });

  it("refuses duplicate names", async () => {
    const before = await getSectorSettings(adminA);
    const err = await caught(
      saveSectors(adminA, [...rows(before), { key: null, name: "agriculture", archived: false }]),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.[`${before.length}.name`]).toBe("Give each sector a different name.");
  });
});

describe("archived sectors", () => {
  it("are not offered for a new lead or a changed account, but a record keeps its own", async () => {
    const before = await getSectorSettings(adminA);
    await saveSectors(
      adminA,
      rows(before).map((s) =>
        s.key === "MINING" || s.key === "RETAIL" ? { ...s, archived: true } : s,
      ),
    );

    const newLead = await caught(
      createLead(adminA, { company: `${TAG} New`, contactName: "Joe", sector: "RETAIL" }),
    );
    expect(newLead.fields?.sector).toBe(
      "That sector is archived. Pick one your organisation uses.",
    );

    const account = { name: `${TAG} Copperbelt Mills`, tier: "TIER2", lifecycle: "ACTIVE" };
    // Keeping its archived sector is fine; moving to another archived one is not.
    await updateAccount(adminA, accountId, { ...account, sector: "MINING" });
    const moved = await caught(updateAccount(adminA, accountId, { ...account, sector: "RETAIL" }));
    expect(moved.code).toBe("VALIDATION");
  });

  it("stay on the sales index while accounts still have them", async () => {
    const vsi = await getVsi(adminA);
    expect(vsi.map((r) => r.sector)).toContain("MINING");
    expect(vsi.map((r) => r.sector)).not.toContain("RETAIL");
    expect(vsi.map((r) => r.sector)).toContain("AGRICULTURE");
    expect(vsi.find((r) => r.sector === "MINING")?.name).toBe("Mining & quarrying");
    const drill = await getSectorDrilldown(adminA, "MINING");
    expect(drill).toMatchObject({ name: "Mining & quarrying", ranked: vsi.length });
    expect((await caught(getSectorDrilldown(adminA, "RETAIL"))).code).toBe("NOT_FOUND");
  });
});

describe("another organisation's sectors are never shown or used", () => {
  it("B's list is untouched by A's changes", async () => {
    expect((await getSectors(adminB)).map((s) => s.key)).toEqual(DEFAULT_SECTORS.map((s) => s.key));
  });

  it("A's new sector cannot be given to B's records", async () => {
    const err = await caught(
      createLead(adminB, { company: `${TAG} B lead`, contactName: "Ann", sector: "AGRICULTURE" }),
    );
    expect(err.fields?.sector).toBe("Pick a sector from the list.");
    // Nor by going round the checks: the foreign key names the organisation.
    await expect(
      b.db.account.create({
        data: { name: `${TAG} B`, sector: "AGRICULTURE", ownerId: adminB.id },
      }),
    ).rejects.toThrow();
  });

  it("B cannot change A's list by naming A's keys", async () => {
    const mine = await getSectorSettings(adminB);
    const err = await caught(
      saveSectors(adminB, [...rows(mine), { key: "AGRICULTURE", name: "Theirs", archived: false }]),
    );
    expect(err.code).toBe("CONFLICT");
    expect((await getSectors(adminA)).find((s) => s.key === "AGRICULTURE")?.name).toBe(
      "Agriculture",
    );
  });

  it("B's index and drilldown know nothing of A's sectors", async () => {
    expect((await getVsi(adminB)).map((r) => r.sector)).not.toContain("AGRICULTURE");
    expect((await caught(getSectorDrilldown(adminB, "AGRICULTURE"))).code).toBe("NOT_FOUND");
  });
});

describe("onboarding's proposed sectors", () => {
  it("keep matching sectors, add new ones, drop unused ones and archive used ones", async () => {
    const c = await createTestOrg(`${TAG}c`);
    try {
      const admin = await c.user("admin", "ADMIN");
      await c.db.account.create({
        data: { name: `${TAG} C`, sector: "ENERGY", ownerId: admin.id },
      });
      const saved = await applyProposedSectors(admin, ["Retail", "Hospitality"]);
      expect(saved.map((s) => [s.key, s.name, s.archived])).toEqual([
        ["RETAIL", "Retail", false],
        ["HOSPITALITY", "Hospitality", false],
        ["ENERGY", "Energy", true],
      ]);
      expect((await caught(applyProposedSectors(admin, []))).code).toBe("VALIDATION");
    } finally {
      await c.remove();
    }
  });
});

describe("deleting an organisation", () => {
  it("takes its sectors with it, even while its accounts use them", async () => {
    const d = await createTestOrg(`${TAG}d`);
    const admin = await d.user("admin", "ADMIN");
    await d.db.account.create({ data: { name: `${TAG} D`, sector: "MINING", ownerId: admin.id } });
    await db.organisation.delete({ where: { id: d.id } });
    expect(await db.sectorOption.count({ where: { organisationId: d.id } })).toBe(0);
    await d.remove();
  });
});
