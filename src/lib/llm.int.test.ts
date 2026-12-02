import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

import { generateNarrative, generateNarrativeResult } from "./llm";
import type { NarrativeRequest, Transport } from "./narrative-client";

// E5-02: the AiArtifact cache against a real database. Brutus is a fake transport; no test
// calls the real one (docs/05-qa/01-test-strategy.md, "AI features", rules 1, 4 and 5).
const TAG = `llm${Date.now().toString(36)}`;
let org: TestOrg;
const refId = `${TAG}:DRAAS`;
const request: NarrativeRequest = {
  kind: "RECO_NARRATIVE",
  refId,
  prompt: `${TAG}\nAccount: Zambezi Commercial Bank\nAdoption probability: 70%`,
  fallback: "Recommend DRaaS (70%): Colocation customers without disaster recovery.",
  task: { kind: "recommendation", facts: ["Account: Zambezi Commercial Bank"] },
};
const env = { url: "https://brutus.test", apiKey: "test-key" };

function fakeBrutus(reply: (n: number) => string) {
  let calls = 0;
  const transport: Transport = async () => {
    calls += 1;
    return {
      status: 200,
      body: { success: true, data: { text: reply(calls) }, metadata: { model: "fake-1" } },
    };
  };
  return { transport, calls: () => calls };
}
const silent = { warn: () => {} };
const rows = (ref = refId) =>
  org.db.aiArtifact.findMany({ where: { refId: ref }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
});

afterAll(async () => {
  await org?.remove();
});

describe("generateNarrative with the AiArtifact cache", () => {
  it("stores the reply, and a repeat makes no call (cache hit)", async () => {
    const brutus = fakeBrutus((n) => `Offer DRaaS, reply ${n}.`);
    const first = await generateNarrativeResult(org.id, request, {
      env,
      transport: brutus.transport,
    });
    expect(first).toEqual({ text: "Offer DRaaS, reply 1.", source: "brutus" });
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "RECO_NARRATIVE",
      prompt: request.prompt,
      output: "Offer DRaaS, reply 1.",
      model: "fake-1",
    });

    const second = await generateNarrativeResult(org.id, request, {
      env,
      transport: brutus.transport,
    });
    expect(second).toEqual({ text: "Offer DRaaS, reply 1.", source: "cache" });
    expect(brutus.calls()).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("the cache works with no key at all: cached text is still served", async () => {
    const out = await generateNarrativeResult(org.id, request, {
      env: { url: undefined, apiKey: undefined },
      ...silent,
    });
    expect(out).toEqual({ text: "Offer DRaaS, reply 1.", source: "cache" });
  });

  it("changed inputs (a new probability) are a miss: a new call, and the row is replaced", async () => {
    const brutus = fakeBrutus(() => "Offer DRaaS at the new odds.");
    const changed = { ...request, prompt: request.prompt.replace("70%", "75%") };
    const out = await generateNarrativeResult(org.id, changed, {
      env,
      transport: brutus.transport,
    });
    expect(out.source).toBe("brutus");
    expect(brutus.calls()).toBe(1);
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      prompt: changed.prompt,
      output: "Offer DRaaS at the new odds.",
    });
  });

  it("regenerate bypasses the cache and replaces the row", async () => {
    const brutus = fakeBrutus(() => "A fresh take on DRaaS.");
    const changed = { ...request, prompt: request.prompt.replace("70%", "75%") };
    const out = await generateNarrativeResult(
      org.id,
      { ...changed, regenerate: true },
      { env, transport: brutus.transport },
    );
    expect(out).toEqual({ text: "A fresh take on DRaaS.", source: "brutus" });
    expect(brutus.calls()).toBe(1);
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.output).toBe("A fresh take on DRaaS.");
  });
});

describe("failures write nothing to AiArtifact and return the template", () => {
  const fresh = (suffix: string): NarrativeRequest => ({
    ...request,
    refId: `${TAG}:${suffix}`,
    prompt: `${request.prompt}\n${suffix}`,
  });

  it.each<[string, Parameters<typeof generateNarrativeResult>[2]]>([
    ["key unset", { env: { url: env.url, apiKey: undefined } }],
    ["HTTP error", { env, transport: async () => ({ status: 500, body: null }) }],
    ["timeout", { env, transport: () => new Promise(() => {}), timeoutMs: 30 }],
    ["malformed reply", { env, transport: async () => ({ status: 200, body: "<html>" }) }],
  ])("%s", async (name, deps) => {
    const req = fresh(name);
    const text = await generateNarrative(org.id, req, { ...deps, ...silent });
    expect(text).toBe(request.fallback);
    expect(await rows(req.refId)).toEqual([]);
  });

  it("a rejected reply", async () => {
    const req = {
      ...fresh("rejected"),
      accept: () => ({ ok: false as const, reason: "number not in the facts" }),
    };
    const brutus = fakeBrutus(() => "There is a 99% chance.");
    const text = await generateNarrative(org.id, req, {
      env,
      transport: brutus.transport,
      ...silent,
    });
    expect(text).toBe(request.fallback);
    expect(await rows(req.refId)).toEqual([]);
  });
});
