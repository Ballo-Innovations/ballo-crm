import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { contactedToday } from "./queries";

// Dashboard briefing: the ring counts people on today's list already reached since midnight
// Lusaka time (an engagement on a contact, an outbound message to a lead).
const TAG = `td${Date.now().toString(36)}`;
let org: TestOrg;
let manager: SessionUser;
let reached = "";
let notYet = "";
let yesterday = "";
let leadMessaged = "";
let leadReplied = "";

// 10:00 in Lusaka on 6 Dec 2026 (08:00 UTC); Lusaka's day started at 5 Dec 22:00 UTC.
const NOW = new Date("2026-12-06T08:00:00Z");

beforeAll(async () => {
  org = await createTestOrg(TAG);
  manager = await org.user("manager", "MANAGER", null);
  const account = await org.db.account.create({
    data: { name: `${TAG} Chambeshi Credit Union`, sector: "RETAIL", ownerId: manager.id },
  });
  const contact = (firstName: string) =>
    org.db.contact.create({ data: { accountId: account.id, firstName, lastName: "Banda" } });
  [reached, notYet, yesterday] = (
    await Promise.all([contact("Moses"), contact("Ruth"), contact("Mercy")])
  ).map((c) => c.id);
  await org.db.engagementEvent.createMany({
    data: [
      {
        accountId: account.id,
        contactId: reached,
        type: "MEETING",
        title: "Call",
        occurredAt: new Date("2026-12-05T22:30:00Z"),
      },
      {
        accountId: account.id,
        contactId: yesterday,
        type: "MEETING",
        title: "Call",
        occurredAt: new Date("2026-12-05T21:30:00Z"),
      },
    ],
  });
  const lead = (company: string) =>
    org.db.lead.create({ data: { company: `${TAG} ${company}`, contactName: "Pat" } });
  [leadMessaged, leadReplied] = (await Promise.all([lead("Mansa Agro"), lead("Kabwe Health")])).map(
    (l) => l.id,
  );
  await org.db.leadMessage.createMany({
    data: [
      {
        leadId: leadMessaged,
        channel: "MANUAL",
        direction: "OUT",
        body: "Hello",
        sentAt: new Date("2026-12-06T07:00:00Z"),
      },
      {
        leadId: leadReplied,
        channel: "MANUAL",
        direction: "IN",
        body: "Hi",
        sentAt: new Date("2026-12-06T07:00:00Z"),
      },
    ],
  });
});

afterAll(() => org.remove());

describe("contactedToday", () => {
  it("counts engagements and outbound lead messages since midnight in Lusaka only", async () => {
    const ids = await contactedToday(
      manager,
      [
        { id: reached, kind: "contact" },
        { id: notYet, kind: "contact" },
        { id: yesterday, kind: "contact" },
        { id: leadMessaged, kind: "lead" },
        { id: leadReplied, kind: "lead" },
      ],
      NOW,
    );
    expect([...ids].sort()).toEqual([reached, leadMessaged].sort());
  });

  it("returns an empty set for an empty list", async () => {
    expect((await contactedToday(manager, [], NOW)).size).toBe(0);
  });
});
