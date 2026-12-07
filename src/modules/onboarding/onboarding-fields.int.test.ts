import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { completeOnboarding, draftSetup } from "./mutations";

// E21-04: Brutus drafts custom fields at setup; finishing creates the ones the admin kept,
// once, within the plan's limit. Brutus down proposes none. No live call.
const TAG = `obf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const reply = {
  stages: [
    { name: "Trial booked", probability: 20 },
    { name: "Trial done", probability: 50 },
  ],
  sectors: ["Under 10s", "Seniors"],
  products: [],
  customFields: [
    { entity: "CONTACT", label: "Date of birth", type: "DATE" },
    { entity: "CONTACT", label: "Age group", type: "SELECT", options: ["Under 10", "Under 14"] },
    { entity: "ACCOUNT", label: "Kit size", type: "TEXT" },
    { entity: "NOWHERE", label: "Bad", type: "TEXT" },
  ],
};
const brutus: Transport = async () => ({
  status: 200,
  body: { success: true, data: { text: JSON.stringify(reply) }, metadata: { model: "fake" } },
});
const down: Transport = async () => {
  throw new Error("down");
};
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let club: TestOrg;
let quiet: TestOrg;
let coach: SessionUser;
let quietAdmin: SessionUser;

beforeAll(async () => {
  club = await createTestOrg(TAG);
  quiet = await createTestOrg(`${TAG}q`);
  await db.organisation.updateMany({
    where: { id: { in: [club.id, quiet.id] } },
    data: { onboardedAt: null, plan: "STARTER" },
  });
  coach = await club.user("admin", "ADMIN");
  quietAdmin = await quiet.user("admin", "ADMIN");
}, 60_000);

afterAll(async () => {
  await club.remove();
  await quiet.remove();
}, 60_000);

const finish = (user: SessionUser, setup: object) =>
  completeOnboarding(user, { stages: undefined, ...setup });

describe("custom fields drafted at setup (E21-04)", () => {
  it("drafts the fields that pass the schema, dropping the rest", async () => {
    const draft = await draftSetup(
      coach,
      { industry: "A youth football club in Kabwe for boys and girls aged 6 to 16." },
      { env, transport: brutus, warn: () => {} },
    );
    expect(draft.source).toBe("ai");
    expect(draft.setup.customFields?.map((f) => f.label)).toEqual([
      "Date of birth",
      "Age group",
      "Kit size",
    ]);
  });

  it("refuses more fields than the plan allows, saving nothing", async () => {
    const draft = await draftSetup(
      coach,
      { industry: "A youth football club in Kabwe for boys and girls aged 6 to 16." },
      { env, transport: brutus, warn: () => {} },
    );
    const many = Array.from({ length: 8 }, (_, i) => ({
      entity: "ACCOUNT",
      label: `Extra ${i + 1}`,
      type: "TEXT",
    }));
    await club.db.customFieldDef.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        entity: "LEAD" as const,
        key: `pre${i}`,
        label: `Pre ${i}`,
        type: "TEXT" as const,
      })),
    });
    const err = await caught(finish(coach, { ...draft.setup, customFields: many }));
    expect(err.code).toBe("VALIDATION");
    expect(err.message).toMatch(/allows 10 custom fields/);
    expect(await club.db.customFieldDef.count()).toBe(5);
    expect(
      (await db.organisation.findUniqueOrThrow({ where: { id: club.id } })).onboardedAt,
    ).toBeNull();
    await club.db.customFieldDef.deleteMany({});
  });

  it("creates the fields the admin kept, once", async () => {
    const draft = await draftSetup(
      coach,
      { industry: "A youth football club in Kabwe for boys and girls aged 6 to 16." },
      { env, transport: brutus, warn: () => {} },
    );
    const kept = draft.setup.customFields!.filter((f) => f.label !== "Kit size");
    await finish(coach, { ...draft.setup, customFields: kept });
    await finish(coach, { ...draft.setup, customFields: kept });
    const rows = await club.db.customFieldDef.findMany({
      orderBy: { label: "asc" },
      select: { entity: true, label: true, type: true, options: true },
    });
    expect(rows).toEqual([
      { entity: "CONTACT", label: "Age group", type: "SELECT", options: ["Under 10", "Under 14"] },
      { entity: "CONTACT", label: "Date of birth", type: "DATE", options: [] },
    ]);
    expect(await club.db.auditLog.count({ where: { entity: "CustomFieldDef" } })).toBe(2);
  });

  it("proposes none when Brutus is down, and never touches another organisation", async () => {
    const draft = await draftSetup(
      quietAdmin,
      { industry: "A youth football club in Kabwe for boys and girls aged 6 to 16." },
      { env, transport: down, warn: () => {} },
    );
    expect(draft.source).toBe("template");
    expect(draft.setup.customFields ?? []).toEqual([]);
    await finish(quietAdmin, draft.setup);
    expect(await quiet.db.customFieldDef.count()).toBe(0);
  });
});
