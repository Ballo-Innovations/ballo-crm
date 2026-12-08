import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { listRenewals } from "@/modules/contracts/queries";
import { refreshInsights } from "@/modules/intelligence/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runSource } from "../../runner";

// E13-17 against a real database. The ticket names the seed's six contracts ending within 90
// days; integration tests never rely on the seed (docs/05-qa/01-test-strategy.md), so this builds
// the same picture with createTestOrg: six signed or active contracts ending inside 90 days, each
// on its own account, plus the contracts the source must leave alone.
const TAG = `rnw${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const NOW = new Date("2026-12-08T08:00:00.000Z");
const DAY = 86_400_000;
const DUE_IN = [8, 21, 37, 52, 66, 84];

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let templateId: string;
const due: { contractId: string; accountId: string }[] = [];
const skipped: Record<"later" | "terminated" | "renewed" | "hasLead", string> = {
  later: "",
  terminated: "",
  renewed: "",
  hasLead: "",
};

async function account(name: string) {
  return org.db.account.create({
    data: { name: `${TAG} ${name}`, sector: "RETAIL", ownerId: rep.id },
  });
}

async function contract(
  accountId: string,
  days: number,
  over: Partial<Prisma.ContractUncheckedCreateInput> = {},
) {
  return org.db.contract.create({
    data: {
      accountId,
      templateId,
      title: `${TAG} MSA ${days}`,
      status: "ACTIVE",
      annualValue: 50_000_000 + days,
      startDate: new Date(NOW.getTime() - 300 * DAY),
      endDate: new Date(NOW.getTime() + days * DAY),
      mergeData: {},
      ...over,
    },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  templateId = (
    await org.db.contractTemplate.create({ data: { name: `${TAG} MSA`, body: "# MSA" } })
  ).id;
  for (const [i, days] of DUE_IN.entries()) {
    const a = await account(`Due ${i}`);
    const c = await contract(a.id, days, i === 0 ? { status: "SIGNED" } : {});
    due.push({ contractId: c.id, accountId: a.id });
  }
  skipped.later = (await contract((await account("Later")).id, 120)).id;
  skipped.terminated = (
    await contract((await account("Terminated")).id, 40, {
      status: "TERMINATED",
      terminatedAt: NOW,
    })
  ).id;
  const renewedAccount = await account("Renewed");
  const renewed = await contract(renewedAccount.id, 30);
  await contract(renewedAccount.id, 395, { status: "DRAFT", renewedFromId: renewed.id });
  skipped.renewed = renewed.id;
  const leadAccount = await account("Has lead");
  const withLead = await contract(leadAccount.id, 45);
  await org.db.lead.create({
    data: {
      company: leadAccount.name,
      contactName: "Mwila",
      status: "CONTACTED",
      kind: "RENEWAL",
      accountId: leadAccount.id,
      contractId: withLead.id,
    },
  });
  skipped.hasLead = withLead.id;
  await org.db.leadSource.create({ data: { key: "renewals", enabled: true } });
});

afterAll(async () => {
  await org?.remove();
});

describe("renewals source (E13-17)", () => {
  it("makes one NEW RENEWAL lead per due contract, owned by the account owner", async () => {
    const out = await runSource(org.id, "renewals", { now: NOW });
    expect(out.status).toBe("OK");
    expect(out.created).toBe(DUE_IN.length);
    const leads = await org.db.lead.findMany({
      where: { sourceKey: "renewals" },
      include: { evidence: true },
    });
    expect(leads).toHaveLength(DUE_IN.length);
    for (const d of due) {
      const lead = leads.find((l) => l.contractId === d.contractId);
      expect(lead, d.contractId).toBeDefined();
      expect(lead!.kind).toBe("RENEWAL");
      expect(lead!.status).toBe("NEW");
      expect(lead!.accountId).toBe(d.accountId);
      expect(lead!.ownerId).toBe(rep.id);
      expect(lead!.evidence[0]!.kind).toBe("CONTRACT");
      expect(lead!.evidence[0]!.url).toContain(`/contracts/renewals?open=${d.contractId}&mark=`);
    }
  });

  it("leaves contracts later than the notice period, terminated, renewed or with an open lead", async () => {
    const touched = await org.db.lead.findMany({
      where: { sourceKey: "renewals", contractId: { in: Object.values(skipped) } },
    });
    expect(touched).toEqual([]);
    expect(await org.db.lead.count({ where: { contractId: skipped.hasLead } })).toBe(1);
  });

  it("creates nothing new when run twice", async () => {
    const before = await org.db.lead.count();
    const again = await runSource(org.id, "renewals", { now: new Date(NOW.getTime() + DAY) });
    expect(again.status).toBe("OK");
    expect(again.created).toBe(0);
    expect(await org.db.lead.count()).toBe(before);
  });

  it("links each contract on the renewals page to its renewal lead", async () => {
    const rows = await listRenewals(admin, NOW);
    for (const d of due) {
      const row = rows.find((r) => r.id === d.contractId);
      const lead = await org.db.lead.findFirstOrThrow({ where: { contractId: d.contractId } });
      expect(row?.renewalLead?.id, d.contractId).toBe(lead.id);
    }
  });

  it("keeps one reminder per contract: the 90/60/30 insight names the lead the lead links to", async () => {
    await refreshInsights(org.db, NOW);
    await refreshInsights(org.db, NOW);
    for (const d of due) {
      const insights = await org.db.insight.findMany({
        where: { type: "CONTRACT_RENEWAL", accountId: d.accountId },
      });
      expect(insights, d.contractId).toHaveLength(1);
      expect(insights[0]!.body).toContain("renewal lead is open");
      const lead = await org.db.lead.findFirstOrThrow({
        where: { contractId: d.contractId },
        include: { evidence: true },
      });
      expect(lead.evidence.map((e) => e.url)).toContain(insights[0]!.linkHref);
    }
  });
});
