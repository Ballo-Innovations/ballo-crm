import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createFakeBrutus, errorReply, extractReply } from "@/lib/fake-brutus";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { fillForm } from "./fill";
import { getDealHints, getLeadHints } from "./queries";

// E5-10 to E5-14 against a real database. Hints only use records the user can see in their own
// organisation; a read-only user gets nothing; Fill with Brutus keeps only quoted values and
// falls back to the rules. Brutus is the fake from src/lib/fake-brutus.ts.

const TAG = `as${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const DAY = 86_400_000;
const NOW = new Date();

let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let rival: SessionUser;
let viewer: SessionUser;
let stranger: SessionUser;
let accountId = "";
let rivalAccountId = "";

async function deal(
  o: TestOrg,
  owner: SessionUser,
  account: string,
  name: string,
  kwacha: number,
  extra: Record<string, unknown> = {},
) {
  return o.db.opportunity.create({
    data: {
      accountId: account,
      name,
      amount: kwacha * 100,
      stage: "QUALIFY",
      ownerId: owner.id,
      closeDate: new Date(NOW.getTime() + 30 * DAY),
      ...extra,
    },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  rep = await org.user("rep", "REP", "team-a");
  rival = await org.user("rival", "REP", "team-b");
  viewer = await org.user("viewer", "READONLY", null);
  stranger = await other.user("stranger", "ADMIN", null);

  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Mining Ltd`, sector: "MINING", ownerId: rep.id },
    })
  ).id;
  rivalAccountId = (
    await org.db.account.create({
      data: { name: `${TAG} Secret Smelters`, sector: "MINING", ownerId: rival.id },
    })
  ).id;
  // The rep's account: three deals of 100k, 200k, 300k; one open deal to catch duplicates.
  await deal(org, rep, accountId, "Cloud phase one", 100_000);
  await deal(org, rep, accountId, "Cloud phase two", 200_000, { stage: "NEGOTIATE" });
  await deal(org, rep, accountId, "Fibre", 300_000, { stage: "CLOSED_WON", wonAt: NOW });
  // Won deals with a 40-day cycle, the rep's own.
  for (let i = 0; i < 3; i += 1) {
    await deal(org, rep, accountId, `Won ${i}`, 150_000, {
      stage: "CLOSED_WON",
      createdAt: new Date(NOW.getTime() - 50 * DAY),
      wonAt: new Date(NOW.getTime() - 10 * DAY),
    });
  }
  // The rival team's deals: huge values and a 300-day cycle the rep must not learn from.
  for (let i = 0; i < 4; i += 1) {
    await deal(org, rival, rivalAccountId, `Hidden ${i}`, 9_000_000, {
      stage: "CLOSED_WON",
      createdAt: new Date(NOW.getTime() - 310 * DAY),
      wonAt: new Date(NOW.getTime() - 10 * DAY),
    });
  }
  await org.db.lead.create({
    data: {
      company: `${TAG} Lusaka Logistics Limited`,
      contactName: "Chanda Phiri",
      email: `chanda@${TAG}.zm`,
      ownerId: rep.id,
    },
  });
  await org.db.lead.create({
    data: { company: `${TAG} Hidden Haulage`, contactName: "Z", ownerId: rival.id },
  });
  await other.db.lead.create({
    data: { company: `${TAG} Lusaka Logistics`, contactName: "Other org", ownerId: stranger.id },
  });
});

afterAll(async () => {
  await org?.remove();
  await other?.remove();
});

describe("getDealHints", () => {
  it("learns the close date and value from the rep's own visible deals only", async () => {
    const hints = await getDealHints(rep, accountId, NOW);
    expect(hints.closeDateReason).toBe("Today plus your typical 40-day win.");
    expect(hints.closeDate).toBe(new Date(NOW.getTime() + 40 * DAY).toISOString().slice(0, 10));
    // The account's six deals (not lost): 100k, 200k, 300k and three of 150k.
    expect(hints.amount).toEqual({ low: 150_000, typical: 150_000, high: 187_500, count: 6 });
    expect(hints.openDeals.map((d) => d.name).sort()).toEqual([
      "Cloud phase one",
      "Cloud phase two",
    ]);
    expect(hints.openDeals.find((d) => d.name === "Cloud phase two")?.stage).toBe("Negotiate");
    expect(hints.contactCount).toBe(0);
  });

  it("gives no account details for an account the user cannot see", async () => {
    const hints = await getDealHints(rep, rivalAccountId, NOW);
    expect(hints.openDeals).toEqual([]);
    expect(hints.contactCount).toBeNull();
    expect(hints.products).toEqual([]);
  });

  it("gives another organisation nothing of this one", async () => {
    const hints = await getDealHints(stranger, accountId, NOW);
    expect(hints.openDeals).toEqual([]);
    expect(hints.amount).toBeNull();
    expect(hints.closeDateReason).toMatch(/90 days/);
  });

  it("refuses a read-only user", async () => {
    await expect(getDealHints(viewer, accountId, NOW)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("getLeadHints", () => {
  it("finds a visible lead by company, ignoring case and legal suffixes, and by email", async () => {
    const byName = await getLeadHints(rep, { company: `${TAG} lusaka logistics`, email: "" });
    expect(byName.duplicates).toHaveLength(1);
    expect(byName.duplicates[0]).toMatchObject({
      label: `${TAG} Lusaka Logistics Limited`,
      detail: "Lead, New",
    });
    const byEmail = await getLeadHints(rep, { company: "", email: `CHANDA@${TAG}.zm` });
    expect(byEmail.duplicates[0]?.detail).toBe("Lead, New, same email");
  });

  it("finds a visible account by company", async () => {
    const out = await getLeadHints(rep, { company: `${TAG} Kafue Mining`, email: "" });
    expect(out.duplicates).toEqual([
      expect.objectContaining({
        id: accountId,
        detail: "Account",
        href: `/accounts?open=${accountId}`,
      }),
    ]);
  });

  it("does not show another team's lead or another organisation's", async () => {
    expect(
      (await getLeadHints(rep, { company: `${TAG} Hidden Haulage`, email: "" })).duplicates,
    ).toEqual([]);
    const strangerView = await getLeadHints(stranger, {
      company: `${TAG} Lusaka Logistics`,
      email: "",
    });
    expect(strangerView.duplicates.map((d) => d.label)).toEqual([`${TAG} Lusaka Logistics`]);
  });

  it("does nothing with nothing to look for", async () => {
    expect(await getLeadHints(rep, { company: "", email: "" })).toEqual({ duplicates: [] });
  });
});

describe("fillForm", () => {
  it("keeps Brutus's quoted values and matches the account", async () => {
    const text = `${TAG} Kafue Mining Ltd want a deal worth K250k, closing end of March.`;
    const fake = createFakeBrutus([
      {
        when: "Kafue Mining",
        reply: extractReply({
          accountName: { value: `${TAG} Kafue Mining Ltd`, quote: `${TAG} Kafue Mining Ltd want` },
          amount: { value: "K250k", quote: "worth K250k" },
          closeDate: { value: "end of March", quote: "closing end of March" },
          name: { value: "Invented name", quote: "not in the text" },
        }),
      },
    ]);
    const out = await fillForm(rep, { form: "deal", text }, fake.deps, NOW);
    expect(fake.calls).toHaveLength(1);
    expect(out.source).toBe("brutus");
    expect(out.values.accountId).toBe(accountId);
    expect(out.values.amount).toBe("250000");
    expect(out.values.closeDate).toMatch(/^\d{4}-03-31$/);
    // The name had no matching quote, so it was dropped.
    expect(out.values.name).toBeUndefined();
  });

  it("falls back to the rules when Brutus fails", async () => {
    const fake = createFakeBrutus([{ when: () => true, reply: errorReply(503) }]);
    const sig = `Mwila Banda\n${TAG} Copperbelt Water Ltd\nmwila@cbw.co.zm\n+260 977 123 456`;
    const out = await fillForm(rep, { form: "lead", text: sig }, fake.deps, NOW);
    expect(out).toEqual({
      source: "rules",
      values: {
        contactName: "Mwila Banda",
        company: `${TAG} Copperbelt Water Ltd`,
        email: "mwila@cbw.co.zm",
        phone: "+260 977 123 456",
      },
    });
  });

  it("never fills an account the user cannot see", async () => {
    const fake = createFakeBrutus([{ when: () => true, reply: errorReply(503) }]);
    const out = await fillForm(
      rep,
      { form: "deal", text: `New deal with ${TAG} Secret Smelters for K90k` },
      fake.deps,
      NOW,
    );
    expect(out.values.accountId).toBeUndefined();
    expect(out.values.amount).toBe("90000");
  });

  it("refuses a read-only user and empty text", async () => {
    await expect(fillForm(viewer, { form: "lead", text: "Mwila Banda" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(fillForm(rep, { form: "lead", text: " " })).rejects.toThrow();
  });
});
