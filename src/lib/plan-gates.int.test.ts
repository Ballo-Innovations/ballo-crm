import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { userFromApiKey } from "@/lib/api-auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { generateNarrativeResult } from "@/lib/llm";
import type { Transport } from "@/lib/narrative-client";
import { createApiKey } from "@/modules/cims/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

// ADR-005, plans (src/lib/plans.ts): wording by Brutus and API access start at Growth. What the
// pricing page says a plan includes is what the product enforces.
const TAG = `pg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

function brutus() {
  let calls = 0;
  const transport: Transport = async () => {
    calls += 1;
    return {
      status: 200,
      body: { success: true, data: { text: "Written by Brutus." }, metadata: { model: "fake" } },
    };
  };
  return { deps: { env, transport, warn: () => {} }, calls: () => calls };
}

const request = (refId: string) => ({
  kind: "FOCUS_ONELINER" as const,
  refId,
  prompt: `${TAG} prompt ${refId}`,
  task: { kind: "focus" as const, facts: ["Deal: test"] },
  fallback: "Template wording.",
});

let starter: TestOrg;
let growth: TestOrg;
let starterAdmin: SessionUser;
let growthAdmin: SessionUser;

beforeAll(async () => {
  starter = await createTestOrg(`${TAG}s`);
  growth = await createTestOrg(`${TAG}g`);
  await db.organisation.update({ where: { id: starter.id }, data: { plan: "STARTER" } });
  await db.organisation.update({ where: { id: growth.id }, data: { plan: "GROWTH" } });
  starterAdmin = await starter.user("admin", "ADMIN");
  growthAdmin = await growth.user("admin", "ADMIN");
}, 60_000);

afterAll(async () => {
  await starter.remove();
  await growth.remove();
}, 60_000);

describe("wording by Brutus", () => {
  it("is the template on Starter, and Brutus is never called", async () => {
    const fake = brutus();
    const out = await generateNarrativeResult(starter.id, request("a"), fake.deps);
    expect(out).toMatchObject({ text: "Template wording.", template: true });
    expect(fake.calls()).toBe(0);
    expect(await starter.db.aiArtifact.count()).toBe(0);
  });

  it("comes from Brutus on Growth", async () => {
    const fake = brutus();
    const out = await generateNarrativeResult(growth.id, request("a"), fake.deps);
    expect(out).toMatchObject({ text: "Written by Brutus.", source: "brutus" });
    expect(fake.calls()).toBe(1);
  });

  it("is still available on Starter for the one thing every plan gets: the onboarding draft", async () => {
    const fake = brutus();
    const out = await generateNarrativeResult(starter.id, request("b"), fake.deps, {
      everyPlan: true,
    });
    expect(out.source).toBe("brutus");
  });
});

describe("API keys", () => {
  it("cannot be made on Starter", async () => {
    const err = await caught(createApiKey(starterAdmin, { name: "ERP sync" }));
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toMatch(/Growth/);
    expect(await starter.db.apiKey.count()).toBe(0);
  });

  it("can be made on Growth, and stop working if the organisation moves down to Starter", async () => {
    const { key } = await createApiKey(growthAdmin, { name: "ERP sync" });
    expect(await userFromApiKey(key)).toMatchObject({ organisationId: growth.id });

    await db.organisation.update({ where: { id: growth.id }, data: { plan: "STARTER" } });
    expect(await userFromApiKey(key)).toBeNull();
    await db.organisation.update({ where: { id: growth.id }, data: { plan: "GROWTH" } });
    expect(await userFromApiKey(key)).not.toBeNull();
  });
});
