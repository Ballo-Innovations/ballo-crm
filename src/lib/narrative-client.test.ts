import { describe, expect, it } from "vitest";

import {
  BRUTUS_TIMEOUT_MS,
  createRateLimiter,
  narrate,
  type NarrativeDeps,
  type NarrativeRequest,
  type StoredNarrative,
} from "./narrative-client";

// E5-02: the Brutus client. No live call in any test: the transport, the store and the
// environment are parameters, and these tests pass fakes. Failure always returns the template
// fallback, writes nothing, logs a warning and never throws.

const request: NarrativeRequest = {
  kind: "RECO_NARRATIVE",
  refId: "acc_1:DRAAS",
  prompt: "Account: Zambezi Commercial Bank\nRecommended product: DRaaS",
  fallback: "Recommend DRaaS (70%): Colocation customers without disaster recovery.",
  task: {
    kind: "recommendation",
    facts: ["Account: Zambezi Commercial Bank", "Recommended product: DRaaS"],
    numbers: [70],
    avoidTerms: ["colocation"],
  },
};

type Call = { url: string; apiKey: string; body: unknown };

function harness(over: Partial<NarrativeDeps> = {}) {
  const calls: Call[] = [];
  const saved: StoredNarrative[] = [];
  const warnings: string[] = [];
  const rows = new Map<string, StoredNarrative>();
  const deps: NarrativeDeps = {
    env: { url: "https://brutus.test", apiKey: "key-123" },
    transport: async (call) => {
      calls.push(call);
      return {
        status: 200,
        body: {
          success: true,
          data: { variations: [{ tone: "plain", headline: "x", bodyText: "Offer DRaaS today." }] },
          metadata: { model: "test-model" },
        },
      };
    },
    store: {
      find: async (kind, prompt) => rows.get(`${kind}:${prompt}`) ?? null,
      save: async (row) => {
        saved.push(row);
        rows.set(`${row.kind}:${row.prompt}`, row);
      },
    },
    warn: (m) => warnings.push(m),
    timeoutMs: 50,
    ...over,
  };
  return { deps, calls, saved, warnings, rows };
}

describe("narrate: the happy path", () => {
  it("POSTs the crm-narrative task to {BRUTUS_API_URL}/brutus/v1/tasks with the Bearer key and the facts (E5-07)", async () => {
    const h = harness();
    const out = await narrate(request, h.deps);
    expect(out).toEqual({ text: "Offer DRaaS today.", source: "brutus" });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({
      url: "https://brutus.test/brutus/v1/tasks",
      apiKey: "key-123",
      body: {
        productId: "ballocrm",
        taskType: "crm-narrative",
        payload: request.task,
      },
    });
    // The facts go as data. The instruction text stays here as the cache key and is not sent.
    expect(JSON.stringify(h.calls[0]!.body)).not.toContain("intent");
    expect((h.calls[0]!.body as { payload: unknown }).payload).toEqual(request.task);
  });

  it("caches the result in the store with the prompt and the model", async () => {
    const h = harness();
    await narrate(request, h.deps);
    expect(h.saved).toEqual([
      {
        kind: "RECO_NARRATIVE",
        refId: "acc_1:DRAAS",
        prompt: request.prompt,
        output: "Offer DRaaS today.",
        model: "test-model",
      },
    ]);
  });

  it("a repeat with the same prompt makes no call", async () => {
    const h = harness();
    await narrate(request, h.deps);
    const again = await narrate(request, h.deps);
    expect(again).toEqual({ text: "Offer DRaaS today.", source: "cache" });
    expect(h.calls).toHaveLength(1);
  });

  it("a changed prompt is a cache miss and a new call", async () => {
    const h = harness();
    await narrate(request, h.deps);
    await narrate({ ...request, prompt: `${request.prompt}\nAdoption probability: 75%` }, h.deps);
    expect(h.calls).toHaveLength(2);
  });

  it("regenerate bypasses the cache and saves again", async () => {
    const h = harness();
    await narrate(request, h.deps);
    const out = await narrate({ ...request, regenerate: true }, h.deps);
    expect(out.source).toBe("brutus");
    expect(h.calls).toHaveLength(2);
    expect(h.saved).toHaveLength(2);
  });

  it("reads the text from a crm-narrative style reply too ({ data: { text } })", async () => {
    const h = harness({
      transport: async () => ({
        status: 200,
        body: { success: true, data: { text: "Offer it." } },
      }),
    });
    expect(await narrate(request, h.deps)).toEqual({ text: "Offer it.", source: "brutus" });
    expect(h.saved[0]!.model).toBe("brutus");
  });

  it("strips a trailing slash from the base URL", async () => {
    const h = harness({ env: { url: "https://brutus.test/", apiKey: "k" } });
    await narrate(request, h.deps);
    expect(h.calls[0]!.url).toBe("https://brutus.test/brutus/v1/tasks");
  });
});

describe("narrate: every failure returns the fallback, writes nothing, warns, never throws", () => {
  const failed = { text: request.fallback, source: "fallback", template: true };

  it("BRUTUS_API_KEY unset: no call at all", async () => {
    const h = harness({ env: { url: "https://brutus.test", apiKey: undefined } });
    expect(await narrate(request, h.deps)).toEqual(failed);
    expect(h.calls).toHaveLength(0);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings).toHaveLength(1);
    expect(h.warnings[0]).toMatch(/BRUTUS_API_KEY/);
  });

  it("BRUTUS_API_URL unset", async () => {
    const h = harness({ env: { url: undefined, apiKey: "k" } });
    expect(await narrate(request, h.deps)).toEqual(failed);
    expect(h.calls).toHaveLength(0);
  });

  it("HTTP error", async () => {
    const h = harness({ transport: async () => ({ status: 502, body: { error: "bad gateway" } }) });
    expect(await narrate(request, h.deps)).toEqual(failed);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings[0]).toMatch(/502/);
  });

  it("network error (the transport throws)", async () => {
    const h = harness({
      transport: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(await narrate(request, h.deps)).toEqual(failed);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings[0]).toMatch(/ECONNREFUSED/);
  });

  it("timeout: a transport that never answers is cut off", async () => {
    const h = harness({ transport: () => new Promise(() => {}), timeoutMs: 30 });
    const started = Date.now();
    expect(await narrate(request, h.deps)).toEqual(failed);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings[0]).toMatch(/timed out/);
  });

  it("the default timeout is 5 seconds", () => {
    expect(BRUTUS_TIMEOUT_MS).toBe(5000);
  });

  it.each<[string, unknown]>([
    ["not an object", "<html>Bad gateway</html>"],
    ["null", null],
    ["success false", { success: false, error: "quota" }],
    ["no data", { success: true }],
    ["no variations", { success: true, data: { variations: [] } }],
    ["text is not a string", { success: true, data: { text: 42 } }],
  ])("malformed reply (%s)", async (_name, body) => {
    const h = harness({ transport: async () => ({ status: 200, body }) });
    expect(await narrate(request, h.deps)).toEqual(failed);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings).toHaveLength(1);
  });

  it("a reply the checker rejects", async () => {
    const h = harness();
    const out = await narrate(
      { ...request, accept: () => ({ ok: false, reason: "number not in the facts" }) },
      h.deps,
    );
    expect(out).toEqual(failed);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings[0]).toMatch(/number not in the facts/);
  });

  it("the checker's tidied text is what gets shown and cached", async () => {
    const h = harness();
    const out = await narrate(
      { ...request, accept: (reply) => ({ ok: true, text: reply.toUpperCase() }) },
      h.deps,
    );
    expect(out.text).toBe("OFFER DRAAS TODAY.");
    expect(h.saved[0]!.output).toBe("OFFER DRAAS TODAY.");
  });

  it("a store that fails to read or write still returns text", async () => {
    const reading = harness({
      store: {
        find: async () => {
          throw new Error("db down");
        },
        save: async () => {},
      },
    });
    expect(await narrate(request, reading.deps)).toEqual(failed);
    const writing = harness({
      store: {
        find: async () => null,
        save: async () => {
          throw new Error("db down");
        },
      },
    });
    expect(await narrate(request, writing.deps)).toEqual({
      text: "Offer DRaaS today.",
      source: "brutus",
    });
    expect(writing.warnings[0]).toMatch(/db down/);
  });
});

describe("the cache key is the kind plus the prompt", () => {
  it("the same prompt under another kind is a miss", async () => {
    const h = harness();
    await narrate(request, h.deps);
    await narrate({ ...request, kind: "FOCUS_ONELINER" }, h.deps);
    expect(h.calls).toHaveLength(2);
  });

  it("the same prompt for another refId is a hit: equal facts get equal words", async () => {
    const h = harness();
    await narrate(request, h.deps);
    const out = await narrate({ ...request, refId: "acc_2:DRAAS" }, h.deps);
    expect(out.source).toBe("cache");
    expect(h.calls).toHaveLength(1);
  });
});

// E10-02: the demo warm-up stores the template so the screens have cached text offline.
describe("storeFallback (demo warm-up)", () => {
  it('stores the template as a cache row with model "template" when Brutus cannot be used', async () => {
    const h = harness({ env: { url: "https://brutus.test", apiKey: undefined } });
    const out = await narrate({ ...request, storeFallback: true }, h.deps);
    expect(out).toEqual({ text: request.fallback, source: "fallback", template: true });
    expect(h.saved).toEqual([
      {
        kind: "RECO_NARRATIVE",
        refId: "acc_1:DRAAS",
        prompt: request.prompt,
        output: request.fallback,
        model: "template",
      },
    ]);
  });

  it("the next read comes from the cache and still says it is the template", async () => {
    const h = harness({ env: { url: undefined, apiKey: undefined } });
    await narrate({ ...request, storeFallback: true }, h.deps);
    expect(await narrate(request, h.deps)).toEqual({
      text: request.fallback,
      source: "cache",
      template: true,
    });
    expect(h.calls).toHaveLength(0);
  });

  it("without the flag a failure still stores nothing", async () => {
    const h = harness({ env: { url: undefined, apiKey: undefined } });
    await narrate(request, h.deps);
    expect(h.saved).toEqual([]);
  });

  it("a real reply is stored as usual, not as the template", async () => {
    const h = harness();
    const out = await narrate({ ...request, storeFallback: true }, h.deps);
    expect(out).toEqual({ text: "Offer DRaaS today.", source: "brutus" });
    expect(h.saved[0]!.model).toBe("test-model");
  });
});

// Found on dev, 2026-12-02: the warm-up cached templates while Brutus could not be used, and the
// cache then kept serving them after Brutus started working.
describe("retryTemplate (the nightly warm-up asks Brutus again for cached template text)", () => {
  const templateRow: StoredNarrative = {
    kind: "RECO_NARRATIVE",
    refId: request.refId,
    prompt: request.prompt,
    output: request.fallback,
    model: "template",
  };

  it("a cached template is replaced by Brutus's text when Brutus can be used", async () => {
    const h = harness();
    h.rows.set(`RECO_NARRATIVE:${request.prompt}`, templateRow);
    const out = await narrate({ ...request, retryTemplate: true, storeFallback: true }, h.deps);
    expect(out).toEqual({ text: "Offer DRaaS today.", source: "brutus" });
    expect(h.calls).toHaveLength(1);
    expect(h.saved.at(-1)).toMatchObject({ output: "Offer DRaaS today.", model: "test-model" });
  });

  it("without the flag a cached template is served as before, with no call", async () => {
    const h = harness();
    h.rows.set(`RECO_NARRATIVE:${request.prompt}`, templateRow);
    const out = await narrate(request, h.deps);
    expect(out).toEqual({ text: request.fallback, source: "cache", template: true });
    expect(h.calls).toHaveLength(0);
  });

  it("with no key the cached template is served, with no call and no warning", async () => {
    const h = harness({ env: { url: "https://brutus.test", apiKey: undefined } });
    h.rows.set(`RECO_NARRATIVE:${request.prompt}`, templateRow);
    const out = await narrate({ ...request, retryTemplate: true }, h.deps);
    expect(out).toEqual({ text: request.fallback, source: "cache", template: true });
    expect(h.calls).toHaveLength(0);
    expect(h.warnings).toHaveLength(0);
  });

  it("cached AI text is never asked for again", async () => {
    const h = harness();
    h.rows.set(`RECO_NARRATIVE:${request.prompt}`, { ...templateRow, output: "AI.", model: "m" });
    const out = await narrate({ ...request, retryTemplate: true }, h.deps);
    expect(out).toEqual({ text: "AI.", source: "cache" });
    expect(h.calls).toHaveLength(0);
  });

  it("when Brutus fails on the retry the template is still what is shown", async () => {
    const h = harness({ transport: async () => ({ status: 503, body: null }) });
    h.rows.set(`RECO_NARRATIVE:${request.prompt}`, templateRow);
    const out = await narrate({ ...request, retryTemplate: true, storeFallback: true }, h.deps);
    expect(out).toEqual({ text: request.fallback, source: "fallback", template: true });
  });
});

// Found on dev, 2026-12-02: the warm-up made about 135 calls at once and Brutus, which allows 60 a
// minute per product, answered 429 to 59 of them.
describe("createRateLimiter: spaces calls evenly", () => {
  function clock() {
    let t = 1_000_000;
    const waits: number[] = [];
    return {
      now: () => t,
      sleep: async (ms: number) => {
        waits.push(ms);
        t += ms;
      },
      advance: (ms: number) => {
        t += ms;
      },
      waits,
    };
  }

  it("the first call goes at once; the next ones wait their turn, 60000 / perMinute apart", async () => {
    const c = clock();
    const pace = createRateLimiter({ perMinute: 40, now: c.now, sleep: c.sleep });
    const starts: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      await pace();
      starts.push(c.now());
    }
    expect(starts.map((s) => s - starts[0]!)).toEqual([0, 1500, 3000, 4500]);
  });

  it("calls made together are given separate slots, never the same one", async () => {
    // All three ask at the same moment, so the clock does not move while they wait.
    const waits: number[] = [];
    const pace = createRateLimiter({
      perMinute: 60,
      now: () => 1_000_000,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await Promise.all([pace(), pace(), pace()]);
    expect(waits.sort((a, b) => a - b)).toEqual([1000, 2000]);
  });

  it("no more than perMinute calls start in any minute", async () => {
    const c = clock();
    const pace = createRateLimiter({ perMinute: 40, now: c.now, sleep: c.sleep });
    const starts: number[] = [];
    for (let i = 0; i < 135; i += 1) {
      await pace();
      starts.push(c.now());
    }
    for (const s of starts) {
      expect(starts.filter((x) => x >= s && x < s + 60_000).length).toBeLessThanOrEqual(40);
    }
  });

  it("after a quiet spell the next call goes at once", async () => {
    const c = clock();
    const pace = createRateLimiter({ perMinute: 40, now: c.now, sleep: c.sleep });
    await pace();
    c.advance(10_000);
    await pace();
    expect(c.waits).toEqual([]);
  });
});

describe("narrate: beforeCall (the warm-up's pacing)", () => {
  it("is awaited before Brutus is called, and its wait does not count against the timeout", async () => {
    const order: string[] = [];
    const h = harness({
      timeoutMs: 50,
      beforeCall: async () => {
        order.push("wait");
        await new Promise((r) => setTimeout(r, 120));
      },
    });
    const inner = h.deps.transport;
    h.deps.transport = async (call) => {
      order.push("call");
      return inner(call);
    };
    const out = await narrate(request, h.deps);
    expect(order).toEqual(["wait", "call"]);
    expect(out.source).toBe("brutus");
  });

  it("is not awaited on a cache hit or with no key", async () => {
    let waited = 0;
    const beforeCall = async () => {
      waited += 1;
    };
    const cached = harness({ beforeCall });
    await narrate(request, cached.deps);
    await narrate(request, cached.deps);
    expect(waited).toBe(1);
    const noKey = harness({ beforeCall, env: { url: "https://brutus.test", apiKey: undefined } });
    await narrate({ ...request, prompt: "other" }, noKey.deps);
    expect(waited).toBe(1);
  });
});

// ADR-005: the onboarding setup draft is free-form text, sent through the general task.
describe("narrate: a free-form draft", () => {
  it("POSTs the instructions through the content-generation task", async () => {
    const h = harness();
    await narrate(
      {
        ...request,
        kind: "ONBOARDING_SETUP",
        task: { kind: "draft", instructions: "Draft a setup." },
      },
      h.deps,
    );
    expect(h.calls[0]!.body).toEqual({
      productId: "ballocrm",
      taskType: "content-generation",
      payload: { intent: "Draft a setup.", customPrompt: "Draft a setup.", variationCount: 1 },
    });
  });
});

// The setup chat's draft is a JSON object in the CRM's own shape. `content-generation` is the
// marketing copywriter and answers only as headline and body, so it goes to `crm-draft`.
describe("narrate: a structured draft", () => {
  it("POSTs the brief through the crm-draft task, and reads the object back as text", async () => {
    const h = harness();
    await narrate(
      {
        ...request,
        kind: "ONBOARDING_SETUP",
        task: { kind: "structured", name: "workspace-setup", instructions: "Draft a setup." },
      },
      h.deps,
    );
    expect(h.calls[0]!.body).toEqual({
      productId: "ballocrm",
      taskType: "crm-draft",
      payload: { kind: "workspace-setup", instructions: "Draft a setup." },
    });
  });
});
