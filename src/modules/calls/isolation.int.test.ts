import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  placeCall,
  refreshCall,
  saveVoicemailMessage,
  wrapUpCall,
  type CallDeps,
} from "./mutations";
import { getCallList, getCallSettings } from "./queries";

// E14-11, ADR-005: another organisation cannot call, follow, wrap up or list this one's people,
// its do-not-contact list does not stop this one's calls, and a voicemail message is one
// person's in one organisation.
const TAG = `cli${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};
let placed = 0;
const http: HttpClient = async () => {
  placed += 1;
  return {
    status: 200,
    body: {
      callId: `${TAG}-${placed}`,
      status: "COMPLETED",
      outcome: "ANSWERED",
      durationSeconds: 60,
    },
  };
};
const deps: CallDeps = { config, http };
const PHONE = "+260977000111";

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let leadA = "";
let contactA = "";

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  leadA = (
    await a.db.lead.create({
      data: {
        company: `${TAG} A lead`,
        contactName: "Mutale Banda",
        phone: PHONE,
        status: "NEW",
        ownerId: adminA.id,
      },
    })
  ).id;
  const account = await a.db.account.create({
    data: { name: `${TAG} A Co`, sector: "RETAIL", ownerId: adminA.id },
  });
  contactA = (
    await a.db.contact.create({
      data: { accountId: account.id, firstName: "Ana", lastName: "A", phone: "+260977000222" },
    })
  ).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("calls across organisations", () => {
  it("B cannot call A's lead or contact, and A's people are not on B's call list", async () => {
    expect((await caught(placeCall(adminB, { type: "lead", id: leadA }, deps))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(placeCall(adminB, { type: "contact", id: contactA }, deps))).code).toBe(
      "NOT_FOUND",
    );
    expect(placed).toBe(0);
    expect((await getCallList(adminB, { source: "leads" })).items).toEqual([]);
    expect((await getCallList(adminB, { source: "tasks" })).items).toEqual([]);
    expect((await getCallList(adminA, { source: "leads" })).items).toHaveLength(1);
  });

  it("B's do-not-contact list does not stop A's call, and B cannot follow or wrap it up", async () => {
    await b.db.doNotContact.create({ data: { kind: "PHONE", value: PHONE } });
    const call = await placeCall(adminA, { type: "lead", id: leadA }, deps);
    expect(call.outcome).toBe("ANSWERED");
    expect((await caught(refreshCall(adminB, call.ref, deps))).code).toBe("NOT_FOUND");
    expect((await caught(wrapUpCall(adminB, { ref: call.ref, note: "Not mine" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await a.db.leadMessage.findUniqueOrThrow({ where: { id: call.ref.id } })).body).toBe(
      "Answered · 1m 0s",
    );
    expect(await b.db.leadMessage.count({})).toBe(0);
    expect(await b.db.integrationLog.count({})).toBe(0);
    expect(await a.db.integrationLog.count({ where: { adapter: "TELEPHONY" } })).toBe(1);
  });

  it("a voicemail message belongs to one person in one organisation", async () => {
    await saveVoicemailMessage(adminA, { message: "A's message." });
    expect((await getCallSettings(adminA, deps)).voicemailMessage).toBe("A's message.");
    expect((await getCallSettings(adminB, deps)).voicemailMessage).toBe("");
  });
});
