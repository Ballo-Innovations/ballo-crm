import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

// E18-01: the platform scale tables. Each belongs to one organisation: a row made in A is not
// visible, countable or changeable from B; existing records get empty custom fields.
const TAG = `e18s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let userId: string;

const failed = (p: Promise<unknown>) =>
  p.then(
    () => false,
    () => true,
  );

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  userId = (await a.user("rep", "REP")).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("existing records keep working", () => {
  it("a lead, account, contact and deal made the old way have empty custom fields", async () => {
    const account = await a.db.account.create({
      data: { name: `${TAG} Co`, sector: "RETAIL", ownerId: userId },
    });
    const contact = await a.db.contact.create({
      data: { accountId: account.id, firstName: "R", lastName: "P" },
    });
    const lead = await a.db.lead.create({ data: { company: `${TAG} L`, contactName: "J" } });
    const deal = await a.db.opportunity.create({
      data: {
        accountId: account.id,
        name: `${TAG} D`,
        amount: 1,
        closeDate: new Date("2031-01-01"),
        ownerId: userId,
      },
    });
    for (const row of [account, contact, lead, deal]) expect(row.customFields).toEqual({});
  });
});

describe("Team, TeamMember and Territory", () => {
  it("nest, stay in their organisation, and a person is in a team once", async () => {
    const parent = await a.db.team.create({ data: { name: "South", managerId: userId } });
    const child = await a.db.team.create({
      data: { name: "Lusaka", parentTeamId: parent.id, members: { create: [{ userId }] } },
      include: { members: true },
    });
    expect(child.members).toHaveLength(1);
    expect(await failed(a.db.teamMember.create({ data: { teamId: child.id, userId } }))).toBe(true);
    await a.db.territory.create({
      data: { name: "Copperbelt", regions: ["Ndola"], sectors: ["MINING"], teamId: child.id },
    });
    // The same names are free in another organisation.
    await b.db.team.create({ data: { name: "South" } });
    expect(await b.db.team.count({ where: {} })).toBe(1);
    expect(await b.db.teamMember.count({ where: { teamId: child.id } })).toBe(0);
    expect(await b.db.territory.count({ where: {} })).toBe(0);
    expect(await failed(b.db.team.update({ where: { id: parent.id }, data: { name: "x" } }))).toBe(
      true,
    );
    // Removing the parent keeps the child, at the top.
    await a.db.team.delete({ where: { id: parent.id } });
    expect(
      (await a.db.team.findUniqueOrThrow({ where: { id: child.id } })).parentTeamId,
    ).toBeNull();
  });
});

describe("CustomFieldDef and MergeLog", () => {
  it("a key is unique per record type, and B sees neither", async () => {
    await a.db.customFieldDef.create({
      data: { entity: "LEAD", key: "budget_owner", label: "Budget owner", type: "TEXT" },
    });
    await a.db.customFieldDef.create({
      data: { entity: "ACCOUNT", key: "budget_owner", label: "Budget owner", type: "TEXT" },
    });
    expect(
      await failed(
        a.db.customFieldDef.create({
          data: { entity: "LEAD", key: "budget_owner", label: "x", type: "NUMBER" },
        }),
      ),
    ).toBe(true);
    await a.db.mergeLog.create({
      data: {
        entity: "Lead",
        keptId: "k",
        mergedId: "m",
        snapshot: { company: "X" },
        byId: userId,
      },
    });
    expect(await b.db.customFieldDef.count({ where: {} })).toBe(0);
    expect(await b.db.mergeLog.count({ where: {} })).toBe(0);
  });
});

describe("WebhookEndpoint, WebhookDelivery and PushSubscription", () => {
  it("deliveries go with their endpoint, and B cannot see or change either", async () => {
    const ep = await a.db.webhookEndpoint.create({
      data: {
        url: "https://hooks.kafue.test/crm",
        secretEnc: "enc",
        secretLast4: "a1b2",
        events: ["deal.won"],
        deliveries: { create: [{ event: "deal.won", eventId: "evt_1", payload: { id: "evt_1" } }] },
      },
      include: { deliveries: true },
    });
    expect(ep.deliveries[0]).toMatchObject({ status: "PENDING", attempts: 0 });
    expect(await b.db.webhookEndpoint.findUnique({ where: { id: ep.id } })).toBeNull();
    expect(await b.db.webhookDelivery.count({ where: { endpointId: ep.id } })).toBe(0);
    expect(
      await failed(b.db.webhookEndpoint.update({ where: { id: ep.id }, data: { active: false } })),
    ).toBe(true);
    await a.db.webhookEndpoint.delete({ where: { id: ep.id } });
    expect(await a.db.webhookDelivery.count({ where: { endpointId: ep.id } })).toBe(0);

    await a.db.pushSubscription.create({
      data: {
        userId,
        endpoint: `https://push.test/${TAG}`,
        p256dh: "k",
        auth: "a",
        deviceLabel: "Phone",
      },
    });
    expect(await b.db.pushSubscription.count({ where: {} })).toBe(0);
  });
});
