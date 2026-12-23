// The Brutus client's logic (E5-02), with everything it touches passed in: the transport, the
// cache store, the environment and the warning log. `src/lib/llm.ts` wires the real ones;
// tests pass fakes, so no test ever calls Brutus (docs/05-qa/01-test-strategy.md, "AI features").

/** ONBOARDING_SETUP is a drafted setup as JSON text (src/modules/onboarding), not a sentence. */
export type NarrativeKind =
  | "RECO_NARRATIVE"
  | "FOCUS_ONELINER"
  | "ONBOARDING_SETUP"
  | "CONTRACT_SUMMARY"
  | "CAMPAIGN_DRAFT"
  | "FORM_DRAFT"
  | "AUTOMATION_DRAFT"
  | "BRIEFING"
  | "CAPTURE"
  | "WIN_LOSS"
  | "ROLE_BRIEF"
  /** E16: a product answer, a thread draft, an agent reply, a call summary and a journey draft. */
  | "PRODUCT_ANSWER"
  | "THREAD_DRAFT"
  | "AGENT_REPLY"
  | "CALL_SUMMARY"
  | "JOURNEY_DRAFT";

export type ReplyCheck = { ok: true; text: string } | { ok: false; reason: string };

/**
 * The payload of Brutus's `crm-narrative` task (E5-07): the rule output as facts. Brutus words
 * them and refuses its own reply when it has a number or an avoided name the facts do not have.
 */
export type NarrativeTask = {
  kind: "recommendation" | "focus";
  /** One fact per entry, for example "Adoption probability: 62%". At most 24, 300 characters each. */
  facts: string[];
  /** Numbers that are facts but are written differently in `facts`. */
  numbers?: number[];
  /** Names the text may use only when a fact has them: the other products. At most 80. */
  avoidTerms?: string[];
};

/**
 * A free-form draft through Brutus's `content-generation` task: the prompt itself is sent. Only
 * for text that is not a narrative over rule output (the onboarding setup draft, ADR-005); the
 * caller's `accept` is then the whole check on the reply.
 */
export type DraftTask = { kind: "draft"; instructions: string };

/**
 * A structured draft through Brutus's `crm-draft` task: one JSON object written to the brief,
 * such as a workspace setup. `content-generation` is the marketing copywriter and answers only
 * in its headline and body shape, so it cannot carry one. `name` says what is being drafted.
 */
export type StructuredTask = { kind: "structured"; name: string; instructions: string };

export type NarrativeRequest = {
  kind: NarrativeKind;
  /** What the text is about, for example `<accountId>:<productCode>`. */
  refId: string;
  prompt: string;
  /** What Brutus is sent. `prompt` is the same facts as text: the cache key, kept in `AiArtifact`. */
  task: NarrativeTask | DraftTask | StructuredTask;
  /** Deterministic text used when no API key is set, the call fails or the reply is rejected. */
  fallback: string;
  /** Checks the reply against the facts and returns the tidied text (`acceptNarrative`). */
  accept?: (reply: string) => ReplyCheck;
  /** Skip the cache, call again and replace the stored text. */
  regenerate?: boolean;
  /**
   * Demo warm-up only (E10-02): when Brutus cannot be used, store the fallback itself (model
   * "template") so the screen has cached text with the network off. Normal calls leave this
   * off and a failure stores nothing.
   */
  storeFallback?: boolean;
  /**
   * Nightly warm-up only: when the cached text is the template and Brutus can be used now, ask
   * Brutus again instead of serving the template. Page views leave this off and stay on the cache.
   */
  retryTemplate?: boolean;
};

/** The `model` of a cache row that holds template text, not a Brutus reply. */
export const TEMPLATE_MODEL = "template";

export type StoredNarrative = {
  kind: NarrativeKind;
  refId: string;
  prompt: string;
  output: string;
  model: string;
};

export type Transport = (call: {
  url: string;
  apiKey: string;
  body: unknown;
  timeoutMs: number;
}) => Promise<{
  status: number;
  body: unknown;
  /** How long Brutus asked to wait before the next call (Retry-After), when it said so. */
  retryAfterSeconds?: number;
  /** Why Brutus refused: the `code` of its error body, for example `rate_limited`. */
  code?: string;
}>;

export type NarrativeDeps = {
  env: { url: string | undefined; apiKey: string | undefined };
  transport: Transport;
  store: {
    /**
     * The cached text for this kind and prompt, if there is one. The cache key is the kind plus
     * the prompt: the test strategy says "a hash of the prompt", and equal text is equal hash,
     * so the store matches on the prompt it already keeps instead of adding a hash column.
     */
    find: (kind: NarrativeKind, prompt: string) => Promise<StoredNarrative | null>;
    /** Stores the text, replacing whatever was stored for the same kind and refId. */
    save: (row: StoredNarrative) => Promise<void>;
  };
  warn: (message: string) => void;
  timeoutMs?: number;
  /**
   * Awaited just before each call to Brutus (not on a cache hit, not without a key), outside the
   * timeout. The nightly warm-up passes `createRateLimiter` here so it stays under Brutus's
   * per-product rate limit; page views pass nothing.
   */
  beforeCall?: () => Promise<void>;
};

export type NarrativeResult = {
  text: string;
  source: "cache" | "brutus" | "fallback";
  /** True when the text is the template, whether it was just built or came from the cache. */
  template?: boolean;
};

/** Brutus gets five seconds; after that the template is shown. */
export const BRUTUS_TIMEOUT_MS = 5000;
/** How BalloCRM identifies itself to Brutus (its usage and billing key). */
export const BRUTUS_PRODUCT_ID = "ballocrm";
/** The Brutus task written for these texts (E5-07, ADR-002). It replaced `content-generation`. */
export const BRUTUS_TASK = "crm-narrative";
/** The general task (ADR-002), used for a free-form draft. */
export const BRUTUS_DRAFT_TASK = "content-generation";
/** The task for a JSON object in a shape the brief gives (the setup chat). */
export const BRUTUS_STRUCTURED_TASK = "crm-draft";

/** The text in a Brutus reply: `data.text` or `data.narrative`, else the first copy variation. */
function replyText(body: unknown): { text: string; model: string } | null {
  if (!body || typeof body !== "object") return null;
  const { success, data, metadata } = body as {
    success?: unknown;
    data?: {
      text?: unknown;
      narrative?: unknown;
      variations?: { bodyText?: unknown }[];
    } | null;
    metadata?: { model?: unknown } | null;
  };
  if (success !== true || !data || typeof data !== "object") return null;
  const text = data.text ?? data.narrative ?? data.variations?.[0]?.bodyText;
  if (typeof text !== "string") return null;
  return { text, model: typeof metadata?.model === "string" ? metadata.model : "brutus" };
}

/**
 * Spaces calls evenly, `60000 / perMinute` ms apart, so no more than `perMinute` start in any
 * minute. Each call reserves the next free slot before it waits, so calls made together never
 * share one. After a quiet spell the next call goes at once. The clock is a parameter for tests.
 */
export function createRateLimiter(opts: {
  perMinute: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): () => Promise<void> {
  const gap = 60_000 / opts.perMinute;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let next = -Infinity;
  return async () => {
    const at = Math.max(now(), next);
    next = at + gap;
    const wait = at - now();
    if (wait > 0) await sleep(wait);
  };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * One narrative: from the cache when the same prompt was answered before, else from Brutus
 * (`POST {url}/brutus/v1/tasks`, `Authorization: Bearer {key}`), checked and cached. With no
 * key, on any error, on a timeout, on a reply that cannot be read or one the checker rejects,
 * it returns the fallback, stores nothing and logs a warning. It never throws.
 */
export async function narrate(
  request: NarrativeRequest,
  deps: NarrativeDeps,
): Promise<NarrativeResult> {
  const fallback: NarrativeResult = { text: request.fallback, source: "fallback", template: true };
  const fail = async (why: string): Promise<NarrativeResult> => {
    deps.warn(`[llm] ${request.kind} ${request.refId}: ${why}; showing the template`);
    if (request.storeFallback) {
      try {
        await deps.store.save({
          kind: request.kind,
          refId: request.refId,
          prompt: request.prompt,
          output: request.fallback,
          model: TEMPLATE_MODEL,
        });
      } catch (err) {
        deps.warn(
          `[llm] ${request.kind} ${request.refId}: could not cache the template: ${String(err)}`,
        );
      }
    }
    return fallback;
  };
  try {
    if (!request.regenerate) {
      const cached = await deps.store.find(request.kind, request.prompt);
      const retry =
        request.retryTemplate &&
        cached?.model === TEMPLATE_MODEL &&
        Boolean(deps.env.apiKey && deps.env.url);
      if (cached && !retry) {
        return {
          text: cached.output,
          source: "cache",
          ...(cached.model === TEMPLATE_MODEL ? { template: true } : {}),
        };
      }
    }
    const { url, apiKey } = deps.env;
    if (!apiKey) return fail("BRUTUS_API_KEY is not set");
    if (!url) return fail("BRUTUS_API_URL is not set");

    if (deps.beforeCall) await deps.beforeCall();
    const timeoutMs = deps.timeoutMs ?? BRUTUS_TIMEOUT_MS;
    const res = await withTimeout(
      deps.transport({
        url: `${url.replace(/\/+$/, "")}/brutus/v1/tasks`,
        apiKey,
        timeoutMs,
        body:
          request.task.kind === "structured"
            ? {
                productId: BRUTUS_PRODUCT_ID,
                taskType: BRUTUS_STRUCTURED_TASK,
                payload: { kind: request.task.name, instructions: request.task.instructions },
              }
            : request.task.kind === "draft"
              ? {
                  productId: BRUTUS_PRODUCT_ID,
                  taskType: BRUTUS_DRAFT_TASK,
                  payload: {
                    intent: request.task.instructions,
                    customPrompt: request.task.instructions,
                    variationCount: 1,
                  },
                }
              : { productId: BRUTUS_PRODUCT_ID, taskType: BRUTUS_TASK, payload: request.task },
      }),
      timeoutMs,
    );
    if (res.status < 200 || res.status >= 300) return fail(`Brutus answered ${res.status}`);
    const reply = replyText(res.body);
    if (!reply) return fail("Brutus sent a reply that could not be read");

    const checked = request.accept
      ? request.accept(reply.text)
      : { ok: true as const, text: reply.text.trim() };
    if (!checked.ok) return fail(`reply rejected (${checked.reason})`);
    if (!checked.text) return fail("reply rejected (empty)");

    try {
      await deps.store.save({
        kind: request.kind,
        refId: request.refId,
        prompt: request.prompt,
        output: checked.text,
        model: reply.model,
      });
    } catch (err) {
      deps.warn(`[llm] ${request.kind} ${request.refId}: could not cache the text: ${String(err)}`);
    }
    return { text: checked.text, source: "brutus" };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}
