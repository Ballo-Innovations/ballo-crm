import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  cancelCampaign,
  createFollowUpTasks,
  disqualifySilentLeads,
  followUpCampaign,
  followUpSequence,
  resumeCampaign,
  sendCampaignTest,
} from "./mutations";
import { campaignPeople, listCampaigns } from "./queries";
import { monthRange } from "./service";

// The Campaigns page (page review, 16 Dec 2026) against a real database: the list's counts and
// reasons, who sees what, the month view, the people of a campaign, Stop and its Undo, Send me a
// test, and the follow-ups for the people who did not reply. The messaging service is faked.
const TAG = `cpg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const DAY = 86_400_000;
// A Tuesday, 10:00 in Lusaka: outside quiet hours.
const NOW = new Date("2026-12-08T08:00:00Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};
function fakeService() {
  const calls: HttpRequest[] = [];
  const http: HttpClient = async (req) => {
    calls.push(req);
    const id = `${TAG}-${calls.length}`;
    return { status: 200, body: { messageId: id, id, status: "QUEUED" } };
  };
  return { calls, deps: { config, http } };
}

let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let other: SessionUser;
let accountA: string;
let contacts: { id: string; email: string; phone: string }[];
let sentId: string;

async function contact(accountId: string, n: number) {
  const email = `${TAG}.c${n}@kafue.zm`;
  const phone = `+26097${String(1_000_000 + n).slice(-7)}${n}`.slice(0, 13);
  const c = await org.db.contact.create({
    data: { accountId, firstName: `Person${n}`, lastName: "Banda", email, phone },
  });
  return { id: c.id, email, phone };
}

async function campaign(
  by: SessionUser,
  data: Omit<Prisma.CampaignUncheckedCreateInput, "createdById" | "name" | "channel"> & {
    name?: string;
    channel?: "SMS" | "EMAIL" | "WHATSAPP";
  },
) {
  return org.db.campaign.create({
    data: {
      channel: "EMAIL",
      audience: "contacts",
      subject: "Hello {{company}}",
      body: "Hi {{contact_first_name}}, shall we talk?",
      ...data,
      name: `${TAG} ${data.name ?? "campaign"}`,
      createdById: by.id,
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  other = await org.user("rep2", "REP");
  accountA = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id, lifecycle: "ACTIVE" },
    })
  ).id;
  const accountB = (
    await org.db.account.create({
      data: { name: `${TAG} Chongwe Cold Chain`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  contacts = [
    await contact(accountA, 1),
    await contact(accountB, 2),
    await contact(accountA, 3),
    await contact(accountA, 4),
    await contact(accountA, 5),
  ];

  // A sent A/B email campaign, five days ago: one reply (that became a lead and a deal), one
  // STOP, one with no reply, one failed, one held back.
  const sentAt = new Date(+NOW - 5 * DAY);
  const opp = await org.db.opportunity.create({
    data: {
      accountId: accountA,
      name: `${TAG} Cold room fibre`,
      amount: 100_000_00,
      weightedValue: 50_000_00,
      stage: "NEGOTIATE",
      ownerId: rep.id,
      closeDate: new Date(+NOW + 30 * DAY),
    },
  });
  const newLead = await org.db.lead.create({
    data: {
      company: `${TAG} Kafue Foods`,
      contactName: "Person One",
      status: "CONVERTED",
      convertedOpportunityId: opp.id,
      ownerId: rep.id,
    },
  });
  const [c1, c2, c3, c4, c5] = contacts as [
    (typeof contacts)[0],
    (typeof contacts)[0],
    (typeof contacts)[0],
    (typeof contacts)[0],
    (typeof contacts)[0],
  ];
  sentId = (
    await campaign(rep, {
      name: "Year-end offer",
      status: "SENT",
      sentAt,
      variants: [
        { key: "A", subject: "Hello", body: "A" },
        { key: "B", subject: "Hello", body: "B" },
      ],
      sends: {
        create: [
          {
            contactId: c1.id,
            address: c1.email,
            variant: "A",
            status: "DELIVERED",
            sentAt,
            repliedAt: new Date(+sentAt + 3600_000),
            createdLeadId: newLead.id,
          },
          {
            contactId: c2.id,
            address: c2.email,
            variant: "B",
            status: "DELIVERED",
            sentAt,
            optedOutAt: new Date(+sentAt + 7200_000),
          },
          { contactId: c3.id, address: c3.email, variant: "A", status: "SENT", sentAt },
          {
            contactId: c4.id,
            address: c4.email,
            status: "FAILED",
            reason: "Invalid number",
            sentAt,
          },
          {
            contactId: c5.id,
            address: c5.email,
            status: "SKIPPED",
            reason: "Has an open support case",
          },
        ],
      },
    })
  ).id;
  await campaign(other, { name: "Not yours", status: "SENT", sentAt });
});

afterAll(async () => {
  await org.remove();
});

describe("the list", () => {
  it("counts that add up, reasons in words, the A/B split and the value of its new leads", async () => {
    const rows = await listCampaigns(rep, {}, NOW);
    const row = rows.find((r) => r.id === sentId)!;
    expect(row.counts).toMatchObject({
      total: 5,
      reached: 3,
      delivered: 2,
      sent: 1,
      replied: 1,
      optedOut: 1,
      noReply: 1,
      failed: 1,
      held: 1,
      newLeads: 1,
    });
    expect(row.failed).toEqual([["Number not in service", 1]]);
    expect(row.held).toEqual([["Has an open support case", 1]]);
    expect(row.variants).toEqual([
      { key: "A", sent: 2, replied: 1 },
      { key: "B", sent: 1, replied: 0 },
    ]);
    expect(row.value).toEqual({ open: 100_000_00, won: 0 });
    expect(row.message.variants?.map((v) => v.key)).toEqual(["A", "B"]);
    expect(row.can).toMatchObject({ followUp: true, calls: true, stop: false, pickWinner: true });
  });

  it("shows a rep their own campaigns and a manager everyone's", async () => {
    const mine = await listCampaigns(rep, {}, NOW);
    expect(mine.some((r) => r.name.endsWith("Not yours"))).toBe(false);
    const all = await listCampaigns(manager, {}, NOW);
    expect(all.some((r) => r.name.endsWith("Not yours"))).toBe(true);
    // A manager may follow up anyone's campaign but only its author adds the calls.
    expect(all.find((r) => r.id === sentId)?.can).toMatchObject({ followUp: true, calls: false });
  });

  it("the month view finds a campaign in its month and not in another", async () => {
    const october = await campaign(rep, {
      name: "October",
      status: "SENT",
      sentAt: new Date("2026-10-10T08:00:00Z"),
      scheduledAt: new Date("2026-10-10T08:00:00Z"),
      createdAt: new Date("2026-10-09T08:00:00Z"),
      updatedAt: new Date("2026-10-10T09:00:00Z"),
    });
    const tz = "Africa/Lusaka";
    const inOct = await listCampaigns(
      rep,
      { month: monthRange({ year: 2026, month: 10 }, tz) },
      NOW,
    );
    expect(inOct.some((r) => r.id === october.id)).toBe(true);
    const inNov = await listCampaigns(
      rep,
      { month: monthRange({ year: 2026, month: 11 }, tz) },
      NOW,
    );
    expect(inNov.some((r) => r.id === october.id)).toBe(false);
  });

  it("says when a sending campaign's next messages go", async () => {
    const c = await campaign(rep, {
      name: "Sending",
      status: "SENDING",
      sends: { create: [{ contactId: contacts[0]!.id, address: contacts[0]!.email }] },
    });
    const row = (await listCampaigns(rep, {}, NOW)).find((r) => r.id === c.id)!;
    expect(row.next).toEqual({ at: NOW, why: "soon" });
    expect(row.can.stop).toBe(true);
  });
});

describe("the people of a campaign", () => {
  it("lists everyone by where they stand, replies first, with reasons in words", async () => {
    const people = await campaignPeople(rep, sentId);
    expect(people.map((p) => p.bucket)).toEqual(["REPLIED", "OPTED", "NOREPLY", "FAILED", "HELD"]);
    expect(people[3]).toMatchObject({ reason: "Number not in service" });
    expect(people[0]?.href).toBe(`/accounts?open=${accountA}&section=contacts`);
  });

  it("is not there for a rep who did not send it", async () => {
    expect((await caught(campaignPeople(other, sentId))).code).toBe("NOT_FOUND");
  });
});

describe("Stop and its Undo", () => {
  async function booked(status: "SCHEDULED" | "PENDING_APPROVAL") {
    return campaign(rep, {
      name: status,
      status,
      scheduledAt: new Date(Date.now() + 2 * DAY),
      sends: {
        create: contacts.slice(0, 2).map((c) => ({ contactId: c.id, address: c.email })),
      },
    });
  }

  it("stops, shows who stopped it, and Undo puts it back as it was", async () => {
    const c = await booked("SCHEDULED");
    await cancelCampaign(rep, { campaignId: c.id });
    const stopped = (await listCampaigns(rep)).find((r) => r.id === c.id)!;
    expect(stopped).toMatchObject({ status: "CANCELLED", stoppedById: rep.id });
    expect(stopped.counts.stopped).toBe(2);
    expect(await resumeCampaign(rep, { campaignId: c.id })).toEqual({
      id: c.id,
      status: "SCHEDULED",
    });
    expect(
      await org.db.campaignSend.count({
        where: { campaignId: c.id, status: "QUEUED", reason: null },
      }),
    ).toBe(2);
  });

  it("a campaign waiting for approval goes back to waiting, never past it", async () => {
    const c = await booked("PENDING_APPROVAL");
    await cancelCampaign(rep, { campaignId: c.id });
    expect((await resumeCampaign(rep, { campaignId: c.id })).status).toBe("PENDING_APPROVAL");
  });

  it("is refused late, for someone else's campaign, and for one that is not stopped", async () => {
    const c = await booked("SCHEDULED");
    await cancelCampaign(rep, { campaignId: c.id });
    expect((await caught(resumeCampaign(other, { campaignId: c.id }))).code).toBe("FORBIDDEN");
    const late = new Date(Date.now() + 20 * 60_000);
    expect((await caught(resumeCampaign(rep, { campaignId: c.id }, late))).code).toBe("CONFLICT");
    await resumeCampaign(rep, { campaignId: c.id });
    expect((await caught(resumeCampaign(rep, { campaignId: c.id }))).code).toBe("CONFLICT");
  });
});

describe("Send me a test", () => {
  it("sends the first person's message, marked as a test, to the user's email, once a minute", async () => {
    const c = await campaign(rep, {
      name: "Test me",
      status: "SCHEDULED",
      scheduledAt: new Date(+NOW + DAY),
      sends: { create: [{ contactId: contacts[2]!.id, address: contacts[2]!.email }] },
    });
    const svc = fakeService();
    const out = await sendCampaignTest(rep, { campaignId: c.id }, svc.deps, NOW);
    expect(out.to).toBe(rep.email);
    expect(svc.calls).toHaveLength(1);
    const body = JSON.stringify(svc.calls[0]?.body);
    expect(body).toContain("[Test]");
    expect(body).toContain("Hi Person3, shall we talk?");
    expect((await org.db.campaign.findUniqueOrThrow({ where: { id: c.id } })).testSentAt).toEqual(
      NOW,
    );
    const again = await caught(
      sendCampaignTest(rep, { campaignId: c.id }, svc.deps, new Date(+NOW + 10_000)),
    );
    expect(again.code).toBe("CONFLICT");
    expect(svc.calls).toHaveLength(1);
  });

  it("asks for a phone for SMS, and only before the campaign goes", async () => {
    const sms = await campaign(rep, {
      name: "SMS test",
      channel: "SMS",
      status: "PENDING_APPROVAL",
      sends: { create: [{ contactId: contacts[2]!.id, address: contacts[2]!.phone }] },
    });
    const svc = fakeService();
    expect((await caught(sendCampaignTest(rep, { campaignId: sms.id }, svc.deps, NOW))).code).toBe(
      "VALIDATION",
    );
    const out = await sendCampaignTest(
      rep,
      { campaignId: sms.id, to: "0971234567" },
      svc.deps,
      NOW,
    );
    expect(out.to).toBe("+260971234567");
    expect((await caught(sendCampaignTest(rep, { campaignId: sentId }, svc.deps, NOW))).code).toBe(
      "CONFLICT",
    );
  });
});

describe("following up the people who did not reply", () => {
  it("a follow-up campaign goes only to those who neither replied nor opted out", async () => {
    const svc = fakeService();
    const out = await followUpCampaign(
      rep,
      {
        campaignId: sentId,
        subject: "Still interested?",
        body: "Hi {{contact_first_name}}, any news?",
      },
      svc.deps,
      NOW,
    );
    expect(out.results.map((r) => r.id)).toEqual([contacts[2]!.id]);
    const made = await org.db.campaign.findUniqueOrThrow({ where: { id: out.campaignId } });
    expect(made.name).toBe(`Follow-up: ${TAG} Year-end offer`);
  });

  it("puts them on a sequence", async () => {
    const seq = await org.db.sequence.create({
      data: {
        name: `${TAG} Nudge`,
        steps: {
          create: [
            { order: 1, waitDays: 1, action: "CREATE_TASK", taskKind: "CALL", taskTitle: "Call" },
          ],
        },
      },
    });
    expect(await followUpSequence(rep, { campaignId: sentId, sequenceId: seq.id }, NOW)).toEqual({
      enrolled: 1,
      skipped: 0,
    });
  });

  it("adds a call per account, leaving out anyone who opted out", async () => {
    const out = await createFollowUpTasks(rep, sentId, 3);
    // Kafue Foods (no reply from Person3); Chongwe's only person opted out.
    expect(out.created).toBe(1);
    expect(out.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("does not follow up a campaign that is still going", async () => {
    const c = await campaign(rep, { name: "Still going", status: "SENDING" });
    expect(
      (await caught(followUpCampaign(rep, { campaignId: c.id, subject: "x", body: "y" }))).code,
    ).toBe("CONFLICT");
  });

  it("disqualifies silent leads, but not one that opted out", async () => {
    const sentAt = new Date(+NOW - 9 * DAY);
    const mk = (name: string) =>
      org.db.lead.create({
        data: {
          company: `${TAG} ${name}`,
          contactName: name,
          status: "CONTACTED",
          ownerId: rep.id,
        },
      });
    const [quiet, stopped] = [await mk("Quiet Co"), await mk("Stop Co")];
    const c = await campaign(rep, {
      name: "Leads",
      audience: "leads",
      status: "SENT",
      sentAt,
      sends: {
        create: [
          { leadId: quiet.id, address: "0970000001", status: "DELIVERED", sentAt },
          {
            leadId: stopped.id,
            address: "0970000002",
            status: "DELIVERED",
            sentAt,
            optedOutAt: NOW,
          },
        ],
      },
    });
    expect(await disqualifySilentLeads(rep, c.id, NOW)).toEqual({ disqualified: 1 });
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: stopped.id } })).status).toBe(
      "CONTACTED",
    );
  });
});
