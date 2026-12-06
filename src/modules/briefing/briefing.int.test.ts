import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { Transport } from "@/lib/narrative-client";
import { createPerson } from "@/modules/accounts/mutations";
import { checkInPerson, createEvent } from "@/modules/events/mutations";
import { createLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { followUpTask, prepareBriefings, snoozeBriefingItem, wordedBriefing } from "./mutations";
import { getBriefing } from "./queries";

// E21-05: the daily briefing. Regulars who stopped coming, what changed since yesterday,
// snoozes, the one-tap task, Brutus's wording checked against the facts, and isolation.
const TAG = `br${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
let org: TestOrg;
let other: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let otherManager: SessionUser;
let ruthContact = "";
let ruthAccount = "";
const NOW = new Date("2027-05-10T06:00:00Z");

const brutus =
  (text: string): Transport =>
  async () => ({
    status: 200,
    body: { success: true, data: { text }, metadata: { model: "fake" } },
  });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  await org.db.organisation.update({ where: { id: org.id }, data: { plan: "GROWTH" } });
  manager = await org.user("mgr", "MANAGER", `${TAG}-a`);
  rep = await org.user("rep", "REP", `${TAG}-b`);
  otherManager = await other.user("mgr", "MANAGER", `${TAG}-o`);
  ruthAccount = (
    await createPerson(manager, {
      firstName: "Ruth",
      lastName: "Mwansa",
      phone: "0977123456",
      sector: "RETAIL",
    })
  ).id;
  ruthContact = (await org.db.contact.findFirstOrThrow({ where: { accountId: ruthAccount } })).id;
  // Four Sunday services: Ruth came to the first two, then stopped.
  const ids: string[] = [];
  for (const day of ["2027-04-11", "2027-04-18", "2027-04-25", "2027-05-02"]) {
    ids.push(
      (
        await createEvent(manager, {
          title: `Service ${day}`,
          kind: "Service",
          startsAt: `${day}T09:00`,
        })
      ).id,
    );
  }
  await checkInPerson(manager, ids[0]!, ruthContact);
  await checkInPerson(manager, ids[1]!, ruthContact);
  // Something changed in the last day: a new lead.
  await createLead(manager, {
    company: "Banda family",
    contactName: "Peter Banda",
    sector: "RETAIL",
  });
  await org.db.lead.updateMany({
    where: {},
    data: { createdAt: new Date(NOW.getTime() - 60 * 60 * 1000) },
  });
}, 120_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("daily briefing (E21-05)", () => {
  it("lists a regular who stopped coming, with a one-tap call and task, and what changed", async () => {
    const b = await getBriefing(manager, NOW);
    const ruth = b.items.find((i) => i.id === ruthContact);
    expect(ruth).toMatchObject({
      key: `contact:${ruthContact}`,
      name: "Ruth Mwansa",
      reason: "Stopped coming to events",
      phone: "+260977123456",
      taskSubject: { type: "account", id: ruthAccount },
    });
    expect(b.changes).toContain("1 new lead");
  });

  it("respects ownership: a rep does not see someone else's people", async () => {
    const b = await getBriefing(rep, NOW);
    expect(b.items.find((i) => i.id === ruthContact)).toBeUndefined();
  });

  it("snoozes an item for this person only, and it comes back after", async () => {
    await snoozeBriefingItem(manager, { itemKey: `contact:${ruthContact}`, for: "day" }, NOW);
    expect(
      (await getBriefing(manager, NOW)).items.find((i) => i.id === ruthContact),
    ).toBeUndefined();
    const later = new Date(NOW.getTime() + 25 * 60 * 60 * 1000);
    expect(
      (await getBriefing(manager, later)).items.find((i) => i.id === ruthContact),
    ).toBeDefined();
    await org.db.dismissal.deleteMany({});
  });

  it("files a follow-up task due tomorrow in one tap", async () => {
    await followUpTask(manager, { type: "account", id: ruthAccount, name: "Ruth Mwansa" }, NOW);
    const task = await org.db.task.findFirstOrThrow({ where: { accountId: ruthAccount } });
    expect(task.title).toBe("Follow up with Ruth Mwansa");
  });

  it("uses Brutus's wording only when it sticks to the facts", async () => {
    const good = await wordedBriefing(manager, NOW, {
      env,
      transport: brutus(
        "Call Ruth Mwansa first: she has stopped coming to events. Since yesterday: 1 new lead.",
      ),
      warn: () => {},
    });
    expect(good.source).toBe("ai");
    expect(good.summary).toContain("Ruth Mwansa");
    // The first reply is cached for these facts; start fresh so the second one is checked.
    await org.db.aiArtifact.deleteMany({});
    const invented = await wordedBriefing(manager, new Date(NOW.getTime() + 1000), {
      env,
      transport: brutus("Call Ruth Mwansa and the 12 other members who left."),
      warn: () => {},
    });
    expect(invented.source).toBe("template");
    expect(invented.summary).toMatch(/^Start with /);
  });

  it("prepares every member's briefing in the nightly run, without throwing when Brutus is down", async () => {
    const down: Transport = async () => {
      throw new Error("down");
    };
    expect(await prepareBriefings(org.id, NOW, { env, transport: down, warn: () => {} })).toBe(2);
  });

  it("never shows one organisation's people to another", async () => {
    const b = await getBriefing(otherManager, NOW);
    expect(b.items).toEqual([]);
    expect(b.changes).toEqual([]);
  });
});
