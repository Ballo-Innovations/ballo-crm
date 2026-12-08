import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as hookPost } from "@/app/api/v1/webhooks/leads/[source]/route";
import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources } from "../../runner";
import { generateLeadSourceSecret } from "../../webhooks/mutations";

// E13-23 acceptance criteria, through POST /api/v1/webhooks/leads/telephony?org=<slug>:
// - an inbound or missed call from a number that is no contact creates a PHONE lead with the
//   number, the time and whether it was answered, owned by the rep who took it when known;
// - a known contact's call is a CALL event on their account, not a lead;
// - repeat calls from the same number join the open lead;
// - a withheld number creates nothing.
const TAG = `tel${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const KEY = `${TAG}-leadgen-encryption-key-at-least-32-chars`;

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let secret: string;
let savedKey: string | undefined;
let contactId: string;
let accountId: string;

const KNOWN = "+260955700111";
let seq = 0;

function call(over: Record<string, unknown>) {
  seq += 1;
  return {
    id: `${TAG}-${seq}`,
    direction: "inbound",
    from: "0977 123 001",
    startedAt: "2026-12-08T09:00:00Z",
    answered: false,
    ...over,
  };
}

async function post(payload: unknown) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
  const req = new Request(`http://app.test/api/v1/webhooks/leads/telephony?org=${org.slug}`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-signature": signature,
      "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.7`,
    },
  });
  return hookPost(req, { params: Promise.resolve({ source: "telephony" }) });
}

const phoneLeads = (phone: string) =>
  org.db.lead.findMany({ where: { phone, sourceKey: "telephony" }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  savedKey = process.env.LEADGEN_ENCRYPTION_KEY;
  process.env.LEADGEN_ENCRYPTION_KEY = KEY;
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  await ensureLeadSources(org.db);
  ({ secret } = await generateLeadSourceSecret(admin, { key: "telephony" }));
  const account = await org.db.account.create({
    data: { name: `${TAG} Ndola Freight`, sector: "RETAIL", ownerId: admin.id },
  });
  accountId = account.id;
  const contact = await org.db.contact.create({
    data: { accountId, firstName: "Bupe", lastName: "Mulenga", phone: KNOWN },
  });
  contactId = contact.id;
}, 120_000);

afterAll(async () => {
  if (savedKey === undefined) delete process.env.LEADGEN_ENCRYPTION_KEY;
  else process.env.LEADGEN_ENCRYPTION_KEY = savedKey;
  await org?.remove();
});

describe("telephony call events through the webhook", () => {
  it("the telephony source is on for a new organisation", async () => {
    const row = await org.db.leadSource.findFirstOrThrow({ where: { key: "telephony" } });
    expect(row.enabled).toBe(true);
  });

  it("a missed call from an unknown number is a PHONE lead with number, time and answered", async () => {
    const res = await post({ events: [call({ from: "0977 123 001" })] });
    expect(res.status).toBe(200);
    const [lead] = await phoneLeads("+260977123001");
    expect(lead).toMatchObject({ channel: "PHONE", status: "NEW", ownerId: null });
    expect(lead!.notes).toContain("Missed call at 2026-12-08T09:00:00Z.");
    expect(lead!.intake).toMatchObject({
      from: "+260977123001",
      startedAt: "2026-12-08T09:00:00Z",
      answered: false,
    });
  });

  it("an answered call is owned by the rep who took it", async () => {
    const res = await post(
      call({ from: "0966 400 222", answered: true, durationSeconds: 120, agentEmail: rep.email }),
    );
    expect(res.status).toBe(200);
    const [lead] = await phoneLeads("+260966400222");
    expect(lead).toMatchObject({ ownerId: rep.id, status: "NEW" });
    expect(lead!.notes).toContain("Answered call at 2026-12-08T09:00:00Z, 2 min.");
  });

  it("an agent who is not a member of the organisation owns nothing", async () => {
    await post(
      call({ from: "0966 400 333", answered: true, agentEmail: `stranger-${TAG}@example.zm` }),
    );
    const [lead] = await phoneLeads("+260966400333");
    expect(lead!.ownerId).toBeNull();
  });

  it("repeat calls from the same number join the open lead", async () => {
    await post(call({ from: "+260977123001", startedAt: "2026-12-08T11:30:00Z", answered: true }));
    const leads = await phoneLeads("+260977123001");
    expect(leads).toHaveLength(1);
    expect(leads[0]!.notes).toContain("Answered call at 2026-12-08T11:30:00Z");
  });

  it("the same event delivered twice is a duplicate, not a second lead", async () => {
    const event = call({ from: "0977 555 010" });
    await post(event);
    await post(event);
    expect(await phoneLeads("+260977555010")).toHaveLength(1);
  });

  it("a known contact's call is a CALL event on their account, not a lead", async () => {
    await post(call({ from: KNOWN, answered: true, durationSeconds: 30 }));
    expect(await phoneLeads(KNOWN)).toHaveLength(0);
    const event = await org.db.engagementEvent.findFirstOrThrow({
      where: { accountId, contactId, type: "CALL" },
    });
    expect(event.title).toBe("Phone call enquiry");
  });

  it("a withheld number creates nothing", async () => {
    const before = await org.db.lead.count();
    const res = await post({ events: [call({ from: "anonymous" }), call({ from: null })] });
    expect(res.status).toBeLessThan(300);
    expect(await org.db.lead.count()).toBe(before);
  });
});
