// A fake Brutus for tests (E13-06; lead engine spec, section 10). No test calls the real one:
// pass `fake.deps` (or `fake.transport` and `FAKE_BRUTUS_ENV`) to `extractStructured`,
// `classifyText`, `extract` or `classify`, and it answers from recorded replies.
//
//   const fake = createFakeBrutus([
//     { when: "Kafue Fresh Foods", reply: extractReply({ town: { value: "Kafue", quote: "based in Kafue" } }) },
//   ]);
//   const out = await extractStructured(org.id, request, fake.deps);
//   expect(fake.calls).toHaveLength(1);

import type { ExtractPayload } from "./extraction-client";
import type { Transport } from "./narrative-client";

export const FAKE_BRUTUS_ENV = { url: "https://brutus.test", apiKey: "fake-key" } as const;

/** A recorded HTTP answer: a status and a JSON body. */
export type RecordedReply = { status: number; body: unknown };

/** The body Brutus sends for an accepted extraction. */
export function extractReply(
  fields: Record<string, { value: unknown; quote?: string | null }>,
  model = "recorded",
): RecordedReply {
  return { status: 200, body: { success: true, data: { fields }, metadata: { model } } };
}

/** The body Brutus sends for a classification. */
export function classifyReply(label: string, quote: string, model = "recorded"): RecordedReply {
  return { status: 200, body: { success: true, data: { label, quote }, metadata: { model } } };
}

/** Brutus failing with an HTTP status (for example 503 when the task refuses its own answer). */
export function errorReply(status = 503): RecordedReply {
  return { status, body: { success: false, error: "unavailable" } };
}

/** A body that is not a Brutus reply at all. */
export function malformedReply(): RecordedReply {
  return { status: 200, body: "<html>Bad gateway</html>" };
}

/** Never answers: the caller's timeout must fire. */
export const TIMEOUT = "timeout" as const;

export type FakeRule = {
  /** Text the source must contain, or a test on the whole payload. */
  when: string | ((payload: ExtractPayload) => boolean);
  reply: RecordedReply | typeof TIMEOUT;
};

export type FakeBrutus = {
  transport: Transport;
  /** Every payload sent, in order. */
  calls: ExtractPayload[];
  /** Ready-made deps for the extraction client: env, transport, a quiet log. */
  deps: {
    env: { url: string; apiKey: string };
    transport: Transport;
    warn: (message: string) => void;
    timeoutMs: number;
  };
  /** Warnings logged through `deps.warn`. */
  warnings: string[];
};

/**
 * A transport that answers from `rules`, first match wins. A payload no rule matches gets
 * `otherwise` (a 503 by default, as Brutus without the task would answer).
 */
export function createFakeBrutus(
  rules: FakeRule[] | RecordedReply | typeof TIMEOUT = [],
  otherwise: RecordedReply | typeof TIMEOUT = errorReply(503),
): FakeBrutus {
  const list: FakeRule[] = Array.isArray(rules) ? rules : [{ when: () => true, reply: rules }];
  const calls: ExtractPayload[] = [];
  const warnings: string[] = [];
  const transport: Transport = async ({ body }) => {
    const payload = (body as { payload: ExtractPayload }).payload;
    calls.push(payload);
    const rule = list.find((r) =>
      typeof r.when === "string" ? payload.source.includes(r.when) : r.when(payload),
    );
    const reply = rule ? rule.reply : otherwise;
    if (reply === TIMEOUT) return new Promise<never>(() => {});
    return reply;
  };
  return {
    transport,
    calls,
    warnings,
    deps: {
      env: { ...FAKE_BRUTUS_ENV },
      transport,
      warn: (message) => warnings.push(message),
      timeoutMs: 50,
    },
  };
}
