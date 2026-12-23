import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  BRUTUS_PAUSE_DEFAULT_SECONDS,
  BRUTUS_PAUSE_MAX_SECONDS,
  BRUTUS_PAUSE_REFUSED_SECONDS,
  createFetchTransport,
  parseRetryAfter,
  withBrutusPause,
} from "./brutus-transport";
import { extract, type ExtractionDeps } from "./extraction-client";
import { createFakeBrutus, extractReply } from "./fake-brutus";
import {
  narrate,
  type NarrativeDeps,
  type NarrativeRequest,
  type Transport,
} from "./narrative-client";

// Brutus refuses with 429 (rate limit, with Retry-After), 403 `spend_ceiling` (the day's spend
// ceiling) and 402 (reserved for a credit check). Every caller already falls back to its
// template or rules on any non-2xx; these tests are about not calling again while refused.
// No live call: the clock, the transport and `fetch` are parameters.

const call = {
  url: "https://brutus.test/brutus/v1/tasks",
  apiKey: "key-a",
  body: {},
  timeoutMs: 50,
};

const rateLimited = (retryAfter?: number) => ({
  success: false,
  statusCode: 429,
  error: "Too many requests for product ballocrm",
  ...(retryAfter === undefined ? {} : { retryAfter }),
  code: "rate_limited",
});
const spendCeiling = {
  success: false,
  statusCode: 403,
  error: "Daily spend ceiling reached",
  code: "spend_ceiling",
};
const paymentRequired = {
  success: false,
  statusCode: 402,
  error: "No credit left",
  code: "payment_required",
};
const ok = { status: 200, body: { success: true, data: { text: "Hello." } } };

type Reply = Awaited<ReturnType<Transport>>;

/** A transport that answers from a queue (the last answer repeats) and counts its calls. */
function scripted(...replies: Reply[]) {
  const calls: Parameters<Transport>[0][] = [];
  const transport: Transport = async (c) => {
    calls.push(c);
    return replies[Math.min(calls.length - 1, replies.length - 1)]!;
  };
  return { transport, calls };
}

function clock() {
  let t = 1_700_000_000_000;
  return {
    now: () => t,
    advance: (seconds: number) => {
      t += seconds * 1000;
    },
  };
}

function paused(inner: Transport) {
  const c = clock();
  const warnings: string[] = [];
  const transport = withBrutusPause(inner, { now: c.now, warn: (m) => warnings.push(m) });
  return { transport, warnings, advance: c.advance };
}

describe("parseRetryAfter: seconds or an HTTP date", () => {
  const now = Date.parse("2026-12-23T10:00:00Z");

  it("reads whole seconds", () => {
    expect(parseRetryAfter("42", now)).toBe(42);
    expect(parseRetryAfter(" 7 ", now)).toBe(7);
    expect(parseRetryAfter("0", now)).toBe(0);
  });

  it("reads an HTTP date as the seconds from now, rounded up", () => {
    expect(parseRetryAfter("Wed, 23 Dec 2026 10:01:30 GMT", now)).toBe(90);
    expect(parseRetryAfter("Wed, 23 Dec 2026 10:00:00 GMT", now - 500)).toBe(1);
  });

  it("a date in the past is zero", () => {
    expect(parseRetryAfter("Wed, 23 Dec 2026 09:00:00 GMT", now)).toBe(0);
  });

  it("missing, empty or unreadable is undefined", () => {
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
    expect(parseRetryAfter("", now)).toBeUndefined();
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter("-5", now)).toBeUndefined();
    expect(parseRetryAfter("1.5", now)).toBeUndefined();
  });
});

describe("createFetchTransport: one JSON POST, and what the answer says about waiting", () => {
  function fakeFetch(response: Response) {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return response;
    }) as unknown as typeof fetch;
    return { fetchFn, requests };
  }
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });

  it("posts the body as JSON with the Bearer key", async () => {
    const f = fakeFetch(json(200, ok.body));
    const res = await createFetchTransport(f.fetchFn)({ ...call, body: { taskType: "x" } });
    expect(res).toEqual({ status: 200, body: ok.body });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.url).toBe(call.url);
    expect(f.requests[0]!.init.method).toBe("POST");
    expect(f.requests[0]!.init.body).toBe(JSON.stringify({ taskType: "x" }));
    expect(f.requests[0]!.init.headers).toEqual({
      "content-type": "application/json",
      authorization: "Bearer key-a",
    });
  });

  it("with no fetch given, uses the global fetch as it is when the call is made", async () => {
    const transport = createFetchTransport();
    const f = fakeFetch(json(200, ok.body));
    const original = globalThis.fetch;
    globalThis.fetch = f.fetchFn;
    try {
      expect(await transport(call)).toEqual({ status: 200, body: ok.body });
    } finally {
      globalThis.fetch = original;
    }
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.init.cache).toBe("no-store");
  });

  it("a success carries no retryAfterSeconds and no code", async () => {
    const res = await createFetchTransport(fakeFetch(json(200, ok.body)).fetchFn)(call);
    expect(Object.keys(res).sort()).toEqual(["body", "status"]);
  });

  it("429: reads Retry-After in seconds and the body's code", async () => {
    const f = fakeFetch(json(429, rateLimited(60), { "retry-after": "12" }));
    const res = await createFetchTransport(f.fetchFn)(call);
    expect(res).toEqual({
      status: 429,
      body: rateLimited(60),
      retryAfterSeconds: 12,
      code: "rate_limited",
    });
  });

  it("429: reads Retry-After as an HTTP date", async () => {
    const now = Date.parse("2026-12-23T10:00:00Z");
    const f = fakeFetch(
      json(429, rateLimited(), { "retry-after": "Wed, 23 Dec 2026 10:00:45 GMT" }),
    );
    const res = await createFetchTransport(f.fetchFn, () => now)(call);
    expect(res.retryAfterSeconds).toBe(45);
  });

  it("429 without the header: falls back to the body's retryAfter", async () => {
    const res = await createFetchTransport(fakeFetch(json(429, rateLimited(17))).fetchFn)(call);
    expect(res.retryAfterSeconds).toBe(17);
  });

  it("403 spend ceiling: carries the code", async () => {
    const res = await createFetchTransport(fakeFetch(json(403, spendCeiling)).fetchFn)(call);
    expect(res).toEqual({ status: 403, body: spendCeiling, code: "spend_ceiling" });
  });

  it("a body that is not JSON is null, as before", async () => {
    const f = fakeFetch(new Response("<html>Bad gateway</html>", { status: 502 }));
    expect(await createFetchTransport(f.fetchFn)(call)).toEqual({ status: 502, body: null });
  });
});

describe("withBrutusPause: no calls while Brutus is refusing", () => {
  it("passes every answer through untouched when nothing is refused", async () => {
    const inner = scripted(ok);
    const p = paused(inner.transport);
    expect(await p.transport(call)).toBe(ok);
    expect(await p.transport(call)).toBe(ok);
    expect(inner.calls).toEqual([call, call]);
    expect(p.warnings).toHaveLength(0);
  });

  it("429 with Retry-After: the refusal itself is returned as it came", async () => {
    const refusal = {
      status: 429,
      body: rateLimited(20),
      retryAfterSeconds: 20,
      code: "rate_limited",
    };
    const p = paused(scripted(refusal).transport);
    expect(await p.transport(call)).toBe(refusal);
  });

  it("429 with Retry-After: answers 429 without calling until the time is up, then calls again", async () => {
    const inner = scripted(
      { status: 429, body: rateLimited(20), retryAfterSeconds: 20, code: "rate_limited" },
      ok,
    );
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(19);
    expect(await p.transport(call)).toEqual({
      status: 429,
      body: rateLimited(20),
      retryAfterSeconds: 1,
      code: "rate_limited",
    });
    expect(inner.calls).toHaveLength(1);
    p.advance(1);
    expect(await p.transport(call)).toBe(ok);
    expect(inner.calls).toHaveLength(2);
  });

  it("429 without Retry-After: pauses for the default 30 seconds", async () => {
    expect(BRUTUS_PAUSE_DEFAULT_SECONDS).toBe(30);
    const inner = scripted({ status: 429, body: null }, ok);
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(29);
    expect(await p.transport(call)).toEqual({ status: 429, body: null, retryAfterSeconds: 1 });
    expect(inner.calls).toHaveLength(1);
    p.advance(1);
    expect((await p.transport(call)).status).toBe(200);
  });

  it("429 from a transport that only gives the body: uses the body's retryAfter and code", async () => {
    const inner = scripted({ status: 429, body: rateLimited(45) }, ok);
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(44);
    expect(await p.transport(call)).toEqual({
      status: 429,
      body: rateLimited(45),
      retryAfterSeconds: 1,
      code: "rate_limited",
    });
    p.advance(1);
    expect((await p.transport(call)).status).toBe(200);
  });

  it("429 with a huge Retry-After: capped at five minutes", async () => {
    expect(BRUTUS_PAUSE_MAX_SECONDS).toBe(300);
    const inner = scripted({ status: 429, body: null, retryAfterSeconds: 86_400 }, ok);
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(299);
    expect((await p.transport(call)).status).toBe(429);
    p.advance(1);
    expect((await p.transport(call)).status).toBe(200);
    expect(inner.calls).toHaveLength(2);
  });

  it("429 with Retry-After 0 or nonsense: still waits, never a tight loop", async () => {
    for (const retryAfterSeconds of [0, -3, Number.NaN]) {
      const inner = scripted({ status: 429, body: null, retryAfterSeconds }, ok);
      const p = paused(inner.transport);
      await p.transport(call);
      expect((await p.transport(call)).status).toBe(429);
      expect(inner.calls).toHaveLength(1);
    }
  });

  it("402: pauses for ten minutes, whatever Retry-After says", async () => {
    expect(BRUTUS_PAUSE_REFUSED_SECONDS).toBe(600);
    const inner = scripted({ status: 402, body: paymentRequired, retryAfterSeconds: 5 }, ok);
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(599);
    expect(await p.transport(call)).toEqual({
      status: 402,
      body: paymentRequired,
      retryAfterSeconds: 1,
      code: "payment_required",
    });
    expect(inner.calls).toHaveLength(1);
    p.advance(1);
    expect((await p.transport(call)).status).toBe(200);
  });

  it("403 with code spend_ceiling: pauses for ten minutes", async () => {
    const inner = scripted({ status: 403, body: spendCeiling, code: "spend_ceiling" }, ok);
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(599);
    expect(await p.transport(call)).toEqual({
      status: 403,
      body: spendCeiling,
      retryAfterSeconds: 1,
      code: "spend_ceiling",
    });
    expect(inner.calls).toHaveLength(1);
    p.advance(1);
    expect((await p.transport(call)).status).toBe(200);
  });

  it("403 for any other reason never pauses", async () => {
    const inner = scripted({ status: 403, body: { success: false, error: "Forbidden" } });
    const p = paused(inner.transport);
    await p.transport(call);
    await p.transport(call);
    expect(inner.calls).toHaveLength(2);
    expect(p.warnings).toHaveLength(0);
  });

  it("400, 404, 422, 500 and 503 never pause", async () => {
    for (const status of [400, 404, 422, 500, 503]) {
      const inner = scripted({ status, body: { success: false, error: "unavailable" } });
      const p = paused(inner.transport);
      await p.transport(call);
      await p.transport(call);
      expect(inner.calls).toHaveLength(2);
      expect(p.warnings).toHaveLength(0);
    }
  });

  it("a thrown error (timeout, network) is rethrown and never pauses", async () => {
    let n = 0;
    const p = paused(async () => {
      n += 1;
      throw new Error("timed out after 50 ms");
    });
    await expect(p.transport(call)).rejects.toThrow(/timed out/);
    await expect(p.transport(call)).rejects.toThrow(/timed out/);
    expect(n).toBe(2);
  });

  it("a 2xx clears the pause: the next refusal starts a new one and is logged again", async () => {
    const refusal = { status: 429, body: rateLimited(10), retryAfterSeconds: 10 };
    const inner = scripted(refusal, ok, refusal, ok);
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(10);
    expect((await p.transport(call)).status).toBe(200);
    expect((await p.transport(call)).status).toBe(429);
    expect(p.warnings).toHaveLength(2);
    expect((await p.transport(call)).status).toBe(429);
    expect(inner.calls).toHaveLength(3);
  });

  it("still refused after the pause: pauses again", async () => {
    const inner = scripted({ status: 402, body: paymentRequired });
    const p = paused(inner.transport);
    await p.transport(call);
    p.advance(600);
    await p.transport(call);
    await p.transport(call);
    expect(inner.calls).toHaveLength(2);
  });

  it("a success that was already on its way when the refusal came does not lift the pause", async () => {
    let release: (reply: Reply) => void = () => undefined;
    let n = 0;
    const p = paused(async () => {
      n += 1;
      if (n === 1) return new Promise<Reply>((resolve) => (release = resolve));
      return { status: 429, body: rateLimited(20), retryAfterSeconds: 20 };
    });
    const early = p.transport(call);
    expect((await p.transport(call)).status).toBe(429);
    release(ok);
    expect(await early).toBe(ok);
    expect((await p.transport(call)).status).toBe(429);
    expect(n).toBe(2);
  });

  it("is kept per API key: one key's refusal does not stop another key", async () => {
    const calls: string[] = [];
    const p = paused(async (c) => {
      calls.push(c.apiKey);
      return c.apiKey === "key-a"
        ? { status: 429, body: rateLimited(20), retryAfterSeconds: 20 }
        : ok;
    });
    await p.transport(call);
    await p.transport(call);
    expect((await p.transport({ ...call, apiKey: "key-b" })).status).toBe(200);
    expect((await p.transport({ ...call, apiKey: "key-b" })).status).toBe(200);
    expect(calls).toEqual(["key-a", "key-b", "key-b"]);
  });

  it("logs once when a pause starts, with the code and Brutus's text, never the key", async () => {
    const inner = scripted({ status: 429, body: rateLimited(20), retryAfterSeconds: 20 });
    const p = paused(inner.transport);
    await p.transport({ ...call, apiKey: "secret-key-value" });
    await p.transport({ ...call, apiKey: "secret-key-value" });
    await p.transport({ ...call, apiKey: "secret-key-value" });
    expect(p.warnings).toHaveLength(1);
    expect(p.warnings[0]).toMatch(/paused for 20 s/);
    expect(p.warnings[0]).toMatch(/429/);
    expect(p.warnings[0]).toMatch(/rate_limited/);
    expect(p.warnings[0]).toMatch(/Too many requests for product ballocrm/);
    expect(p.warnings[0]).not.toMatch(/secret-key-value/);
  });
});

describe("callers behind the pause keep their fallbacks", () => {
  const narrativeRequest: NarrativeRequest = {
    kind: "RECO_NARRATIVE",
    refId: "acc_1:DRAAS",
    prompt: "Account: Zambezi Commercial Bank\nRecommended product: DRaaS",
    fallback: "Recommend DRaaS (70%): Colocation customers without disaster recovery.",
    task: { kind: "recommendation", facts: ["Recommended product: DRaaS"], numbers: [70] },
  };

  function narrativeDeps(transport: Transport) {
    const warnings: string[] = [];
    const saved: unknown[] = [];
    const deps: NarrativeDeps = {
      env: { url: "https://brutus.test", apiKey: "key-123" },
      transport,
      store: {
        find: async () => null,
        save: async (row) => {
          saved.push(row);
        },
      },
      warn: (m) => warnings.push(m),
      timeoutMs: 50,
    };
    return { deps, warnings, saved };
  }

  it("narrate: 429 then a paused call both give the template, with one call to Brutus", async () => {
    const inner = scripted({ status: 429, body: rateLimited(20), retryAfterSeconds: 20 });
    const h = narrativeDeps(paused(inner.transport).transport);
    const first = await narrate(narrativeRequest, h.deps);
    const second = await narrate(narrativeRequest, h.deps);
    expect(first).toEqual({ text: narrativeRequest.fallback, source: "fallback", template: true });
    expect(second).toEqual(first);
    expect(inner.calls).toHaveLength(1);
    expect(h.saved).toHaveLength(0);
    expect(h.warnings).toHaveLength(2);
    expect(h.warnings[0]).toMatch(/Brutus answered 429/);
    expect(h.warnings[1]).toMatch(/Brutus answered 429/);
  });

  it("narrate: 402 and 403 spend ceiling give the template too", async () => {
    for (const refusal of [
      { status: 402, body: paymentRequired },
      { status: 403, body: spendCeiling },
    ]) {
      const inner = scripted(refusal);
      const h = narrativeDeps(paused(inner.transport).transport);
      expect((await narrate(narrativeRequest, h.deps)).source).toBe("fallback");
      expect((await narrate(narrativeRequest, h.deps)).source).toBe("fallback");
      expect(inner.calls).toHaveLength(1);
    }
  });

  it("extract: 429 then a paused call both return null (the caller's rules), with one call and no retry on the general task", async () => {
    const fake = createFakeBrutus({ status: 429, body: rateLimited(20) });
    const deps: ExtractionDeps = {
      ...fake.deps,
      transport: paused(fake.transport).transport,
      store: { find: async () => null, save: async () => undefined },
      budget: { take: async () => true },
    };
    const request = {
      kind: "tender-test",
      schema: z.object({ company: z.string().optional() }),
      source: "Mansa Water Trust invites bids for fibre at its depots.",
      refId: "lead_1",
    };
    expect(await extract(request, deps)).toBeNull();
    expect(await extract(request, deps)).toBeNull();
    expect(fake.calls).toHaveLength(1);
    expect(fake.warnings).toHaveLength(2);
  });

  it("extract: works again once the pause is over", async () => {
    const good = extractReply({
      company: { value: "Mansa Water Trust", quote: "Mansa Water Trust invites bids" },
    });
    let n = 0;
    const fake = createFakeBrutus([
      { when: () => (n += 1) === 1, reply: { status: 429, body: rateLimited(20) } },
      { when: () => true, reply: good },
    ]);
    const p = paused(fake.transport);
    const deps: ExtractionDeps = {
      ...fake.deps,
      transport: p.transport,
      store: { find: async () => null, save: async () => undefined },
      budget: { take: async () => true },
    };
    const request = {
      kind: "tender-test",
      schema: z.object({ company: z.string().optional() }),
      source: "Mansa Water Trust invites bids for fibre at its depots.",
      refId: "lead_1",
    };
    expect(await extract(request, deps)).toBeNull();
    p.advance(20);
    expect((await extract(request, deps))?.values).toEqual({ company: "Mansa Water Trust" });
  });
});
