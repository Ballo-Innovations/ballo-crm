import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { launchCampaign } from "./mutations";
import { draftForAudience, draftOwnMessages } from "./queries";

// Own messages in a campaign, against a real database: the person written to alone gets their
// own text, everyone else the shared one. The messaging service is faked.
const TAG = `own${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
let org: TestOrg;
let rep: SessionUser;
let calmId: string;
let troubledId: string;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};
function fakeService() {
  const calls: HttpRequest[] = [];
  let n = 0;
  const http: HttpClient = async (req) => {
    calls.push(req);
    n += 1;
    return { status: 200, body: { messageId: `${TAG}-${n}` } };
  };
  return { http, calls };
}
// A Tuesday, 10:00 in Lusaka: outside quiet hours.
const NOW = new Date("2026-12-08T08:00:00Z");

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP");
  const calm = await org.db.account.create({
    data: { name: `${TAG} Calm Ltd`, sector: "RETAIL", ownerId: rep.id, lifecycle: "ACTIVE" },
  });
  const troubled = await org.db.account.create({
    data: { name: `${TAG} Trouble Ltd`, sector: "RETAIL", ownerId: rep.id, lifecycle: "ACTIVE" },
  });
  calmId = (
    await org.db.contact.create({
      data: { accountId: calm.id, firstName: "Calm", lastName: "One", email: `${TAG}-c@x.test` },
    })
  ).id;
  troubledId = (
    await org.db.contact.create({
      data: {
        accountId: troubled.id,
        firstName: "Trouble",
        lastName: "Two",
        email: `${TAG}-t@x.test`,
      },
    })
  ).id;
  await org.db.supportCase.create({
    data: { accountId: troubled.id, subject: "Link down", severity: "HIGH" },
  });
});

afterAll(async () => {
  await org.remove();
});

describe("own messages", () => {
  it("sends the own message to its person and the shared one to the rest", async () => {
    const { http, calls } = fakeService();
    const out = await launchCampaign(
      rep,
      {
        audience: "contacts",
        channel: "email",
        ids: [calmId, troubledId],
        subject: "Your renewal",
        body: "Hi {{contact_first_name}}, shared text.",
        own: [
          {
            id: troubledId,
            subject: "Sorry about the link",
            body: "Hi {{contact_first_name}}, own text.",
          },
        ],
      },
      { config, http },
      NOW,
    );
    expect(out.sent).toBe(2);
    const bodies = calls.map((c) => JSON.stringify(c.body));
    expect(bodies.find((b) => b.includes(`${TAG}-c@x.test`))).toContain("Hi Calm, shared text.");
    const own = bodies.find((b) => b.includes(`${TAG}-t@x.test`));
    expect(own).toContain("Hi Trouble, own text.");
    expect(own).toContain("Sorry about the link");

    const sends = await org.db.campaignSend.findMany({ where: { campaignId: out.campaignId } });
    expect(sends.find((s) => s.contactId === troubledId)?.body).toBe(
      "Hi {{contact_first_name}}, own text.",
    );
    expect(sends.find((s) => s.contactId === calmId)?.body).toBeNull();
  });

  it("writes no own messages when Brutus is not available, so nobody gets a template twice", async () => {
    const r = await draftForAudience(rep, {
      playKey: null,
      channel: "email",
      tone: "friendly",
      language: "en",
      contactId: null,
      goal: "",
      regenerate: false,
      fields: null,
      audience: "contacts",
      ids: [calmId, troubledId],
    });
    expect(r.shared.ai).toBe(false);
    expect(r.shared.body).toContain("{{contact_first_name}}");
    expect(r.own).toEqual([]);
  });
});

describe("own messages for leads", () => {
  it("reads leads without failing and offers nothing when Brutus is not available", async () => {
    const mk = (name: string) =>
      org.db.lead.create({
        data: {
          company: `${TAG} ${name} Co`,
          contactName: `${name} Lead`,
          email: `${TAG}-${name}@l.test`,
          ownerId: rep.id,
        },
      });
    const [a, b] = await Promise.all([mk("Ann"), mk("Ben")]);
    const own = await draftOwnMessages(rep, {
      playKey: null,
      channel: "email",
      tone: "friendly",
      language: "en",
      contactId: null,
      goal: "",
      regenerate: false,
      fields: null,
      audience: "leads",
      ids: [a.id, b.id],
    });
    expect(own).toEqual([]);
  });
});
