import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { erasePerson } from "@/modules/cims/mutations";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { applyRetention, removeDoNotContact } from "./mutations";
import { listDoNotContact } from "./queries";

// ADR-005 for E13-46: one organisation's do-not-contact list, retention run and erase never
// reach another organisation's leads.
const TAG = `dnci${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");
const PHONE = `+26097${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
});

afterAll(async () => {
  for (const o of [a, b]) {
    await o.db.doNotContact.deleteMany({});
    await o.remove();
  }
});

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

describe("do-not-contact isolation", () => {
  it("another organisation's entry does not stop this organisation's lead", async () => {
    await b.db.doNotContact.create({ data: { kind: "PHONE", value: PHONE } });
    const out = await ingestLead(
      { channel: "SMS", phone: PHONE, message: "Fibre for our branch?" },
      { actor: null, organisationId: a.id, now: AT },
    );
    expect(out.kind).toBe("CREATED");
    const inB = await ingestLead(
      { channel: "SMS", phone: PHONE, message: "Fibre for our branch?" },
      { actor: null, organisationId: b.id, now: AT },
    );
    expect(inB.kind).toBe("SUPPRESSED");
  });

  it("an admin cannot see or remove another organisation's entries", async () => {
    expect((await listDoNotContact(adminA)).some((r) => r.value === PHONE)).toBe(false);
    const entry = await b.db.doNotContact.findFirstOrThrow({ where: { value: PHONE } });
    expect((await caught(removeDoNotContact(adminA, { id: entry.id }))).code).toBe("NOT_FOUND");
    expect(await b.db.doNotContact.count({ where: { id: entry.id } })).toBe(1);
  });

  it("retention and erase stay inside the organisation", async () => {
    const old = new Date(AT.getTime() - 200 * 24 * 60 * 60 * 1000);
    const rejectedB = await b.db.lead.create({
      data: {
        company: `${TAG} B`,
        contactName: "B",
        status: "REJECTED",
        createdAt: old,
        updatedAt: old,
      },
    });
    await applyRetention(a.id, AT);
    expect(await b.db.lead.count({ where: { id: rejectedB.id } })).toBe(1);
    const suggestedB = await b.db.lead.create({
      data: { company: `${TAG} B2`, contactName: "C", phone: PHONE, status: "SUGGESTED" },
    });
    await erasePerson(adminA, { phone: PHONE });
    expect(await b.db.lead.count({ where: { id: suggestedB.id } })).toBe(1);
    await erasePerson(adminB, { phone: PHONE });
    expect(await b.db.lead.count({ where: { id: suggestedB.id } })).toBe(0);
  });
});
