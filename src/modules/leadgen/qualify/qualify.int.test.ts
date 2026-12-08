import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ConversationDeps } from "@/modules/integrations/conversation";
import type { HttpRequest, HttpResponse } from "@/modules/integrations/types";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import type { IntakeItem, IntakeOutcome } from "@/modules/pipeline/intake/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { botText } from "./service";
import { BOT_LOG_ADAPTER } from "./runner";

// E13-16: a full qualify conversation on WhatsApp through the intake and the ConversationAdapter's
// mocks, on a real database. The HTTP client is a fake: no network. `fail` makes sends fail.

const TAG = `qb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
// Ends in 0: the other people in this file use the same number ending in 1 to 4, which must never
// be this one (a time-based last digit made them collide one run in ten).
const PHONE = `+26097${String(Date.now()).slice(-7, -1)}0`;

let org: TestOrg;
let fail = false;
let orgName = "";
const sent: HttpRequest[] = [];

const http = async (req: HttpRequest): Promise<HttpResponse> => {
  sent.push(req);
  if (fail) return { status: 500, body: { error: { message: "Provider down" } } };
  if (req.url.endsWith("/meta/messages"))
    return { status: 200, body: { message_id: `m_${TAG}_${sent.length}` } };
  if (req.url.endsWith("/email/send"))
    return { status: 200, body: { messageId: `e_${TAG}_${sent.length}` } };
  return { status: 200, body: { id: `s_${TAG}_${sent.length}`, status: "QUEUED" } };
};
const botDeps: ConversationDeps = {
  http,
  mode: "mock",
  integrationsUrl: "http://mock.invalid",
  registry: {
    http,
    config: { mode: "mock", integrationsUrl: "http://mock.invalid", balloads: { appEnv: "local" } },
  },
};

let clock = Date.now();
/** Each message a little later than the last, so the thread has an order. */
const tick = () => new Date((clock += 60_000));

const ingest = (item: IntakeItem) =>
  ingestLead(item, { actor: null, organisationId: org.id, now: tick(), botDeps });
const idOf = (out: IntakeOutcome) => ("leadId" in out ? out.leadId : "");
const whatsapp = (phone: string, message: string, n: number): IntakeItem => ({
  channel: "WHATSAPP",
  sourceKey: "whatsapp",
  channelRef: `${TAG}-${phone}-${n}`,
  phone,
  contactName: "Bwalya Mulenga",
  message,
});

const outbound = (leadId: string) =>
  org.db.leadMessage.findMany({
    where: { leadId, direction: "OUT" },
    orderBy: [{ sentAt: "asc" }, { id: "asc" }],
  });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  orgName = (await org.db.organisation.findFirstOrThrow({ where: { id: org.id } })).name;
  await org.db.leadSource.create({
    data: {
      key: "whatsapp",
      enabled: true,
      threshold: 0,
      config: { qualifyBot: { enabled: true } },
    },
  });
  await org.db.leadSource.create({
    data: { key: "sms", enabled: true, threshold: 0, config: { qualifyBot: { enabled: false } } },
  });
}, 120_000);

afterAll(async () => {
  await org?.remove();
});

describe("a full qualify conversation on WhatsApp", () => {
  const fill = () => ({ name: "Bwalya Mulenga", organisation: orgName });
  let leadId = "";

  it("answers a new lead at once with the organisation's name and the first question, and stamps first touch", async () => {
    const out = await ingest(whatsapp(PHONE, "Hello, do you do fibre?", 1));
    expect(out.kind).toBe("CREATED");
    leadId = idOf(out);
    const outs = await outbound(leadId);
    expect(outs).toHaveLength(1);
    expect(outs[0]).toMatchObject({ channel: "WHATSAPP", sentById: null });
    expect(outs[0]!.body).toContain(`thank you for contacting ${orgName}`);
    expect(outs[0]!.body).toContain(botText("company", {}, fill()));
    const lead = await org.db.lead.findFirst({ where: { id: leadId } });
    expect(lead?.firstTouchAt).not.toBeNull();
  });

  it("asks for the town, then the service, one at a time, filling the lead from each answer", async () => {
    expect(idOf(await ingest(whatsapp(PHONE, "Ndola Hardware Ltd", 2)))).toBe(leadId);
    expect((await outbound(leadId)).at(-1)?.body).toBe(botText("town", {}, fill()));
    await ingest(whatsapp(PHONE, "Kitwe", 3));
    expect((await outbound(leadId)).at(-1)?.body).toBe(botText("service", {}, fill()));
    await ingest(whatsapp(PHONE, "Fibre for two offices", 4));
    expect((await outbound(leadId)).at(-1)?.body).toBe(botText("done", {}, fill()));
    const lead = await org.db.lead.findFirst({
      where: { id: leadId },
      select: { enrichment: true },
    });
    expect(lead?.enrichment).toMatchObject({
      company: { value: "Ndola Hardware Ltd" },
      town: { value: "Kitwe" },
      service: { value: "Fibre for two offices" },
    });
  });

  it("says nothing more once the flow is done", async () => {
    const before = (await outbound(leadId)).length;
    await ingest(whatsapp(PHONE, "Thanks", 5));
    expect(await outbound(leadId)).toHaveLength(before);
  });
});

describe("when the bot stays quiet", () => {
  it("stops when a rep has replied on the thread", async () => {
    const phone = `${PHONE.slice(0, -1)}1`;
    const leadId = idOf(await ingest(whatsapp(phone, "Hi there", 1)));
    const rep = await org.user("rep", "REP");
    await org.db.leadMessage.create({
      data: {
        leadId,
        channel: "WHATSAPP",
        direction: "OUT",
        body: "Mwila here",
        sentById: rep.id,
        sentAt: tick(),
      },
    });
    const before = (await outbound(leadId)).length;
    await ingest(whatsapp(phone, "Ndola Hardware", 2));
    expect(await outbound(leadId)).toHaveLength(before);
  });

  it("STOP ends it at once and lists the person; nothing more goes out", async () => {
    const phone = `${PHONE.slice(0, -1)}2`;
    const leadId = idOf(await ingest(whatsapp(phone, "Hi there", 1)));
    const before = (await outbound(leadId)).length;
    const out = await ingest(whatsapp(phone, "Lekani", 2));
    expect(out).toEqual({ kind: "SUPPRESSED", reason: "OPTED_OUT" });
    await ingest(whatsapp(phone, "Ndola Hardware", 3));
    expect((await outbound(leadId)).filter((m) => m.sentById === null)).toHaveLength(before);
  });

  it("sends nothing when the source has the bot switched off", async () => {
    const out = await ingest({
      channel: "SMS",
      sourceKey: "sms",
      channelRef: `${TAG}-sms-1`,
      phone: `${PHONE.slice(0, -1)}3`,
      message: "Need internet",
    });
    expect(out.kind).toBe("CREATED");
    expect(await outbound(idOf(out))).toHaveLength(0);
  });

  it("logs a failed send and still saves the lead", async () => {
    fail = true;
    const out = await ingest(whatsapp(`${PHONE.slice(0, -1)}4`, "Hello?", 1));
    fail = false;
    expect(out.kind).toBe("CREATED");
    expect(await org.db.lead.count({ where: { id: idOf(out) } })).toBe(1);
    const logs = await org.db.integrationLog.findMany({ where: { adapter: BOT_LOG_ADAPTER } });
    expect(logs.some((l) => (l.payload as { leadId?: string }).leadId === idOf(out))).toBe(true);
    const lead = await org.db.lead.findFirst({
      where: { id: idOf(out) },
      select: { firstTouchAt: true },
    });
    expect(lead?.firstTouchAt).toBeNull();
  });
});
