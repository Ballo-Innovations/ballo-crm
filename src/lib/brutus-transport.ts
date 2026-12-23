// The HTTP call to Brutus and the pause that stops BalloCRM calling while Brutus is refusing.
// Pure: no database and no environment, so it is unit tested. `src/lib/llm.ts` puts the two
// together into the one real transport every caller uses.

import type { Transport } from "./narrative-client";

/** A 429 with no usable Retry-After pauses calls for this long. */
export const BRUTUS_PAUSE_DEFAULT_SECONDS = 30;
/** No Retry-After pauses calls for longer than this, so a bad header cannot stop AI for hours. */
export const BRUTUS_PAUSE_MAX_SECONDS = 300;
/** A 402, or a 403 with the spend ceiling code, pauses calls for this long. */
export const BRUTUS_PAUSE_REFUSED_SECONDS = 600;
/** The `code` Brutus sends with a 403 when the day's spend ceiling is reached. */
export const BRUTUS_SPEND_CEILING_CODE = "spend_ceiling";

/**
 * A Retry-After header as seconds from `nowMs`: whole seconds ("120") or an HTTP date. A date
 * in the past is 0. Undefined when the header is missing or cannot be read.
 */
export function parseRetryAfter(
  header: string | null | undefined,
  nowMs: number,
): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  // Only a real date: `Date.parse` also accepts bare numbers such as "-5" or "1.5".
  if (!/[a-z]/i.test(value)) return undefined;
  const at = Date.parse(value);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}

function bodyField(body: unknown, key: "code" | "error" | "retryAfter"): unknown {
  if (!body || typeof body !== "object") return undefined;
  return (body as Record<string, unknown>)[key];
}

const isSeconds = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * The real transport: one JSON POST with the Bearer key, aborted at the timeout. A refusal also
 * says how long to wait (the Retry-After header, else the body's `retryAfter`) and why (the
 * body's `code`); both are left out when Brutus did not send them.
 */
export function createFetchTransport(
  fetchFn?: typeof fetch,
  now: () => number = Date.now,
): Transport {
  return async ({ url, apiKey, body, timeoutMs }) => {
    // The global `fetch` is looked up at each call, as before: Next.js replaces it at startup.
    const res = await (fetchFn ?? fetch)(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const reply: unknown = await res.json().catch(() => null);
    const fromBody = bodyField(reply, "retryAfter");
    const retryAfterSeconds =
      parseRetryAfter(res.headers.get("retry-after"), now()) ??
      (isSeconds(fromBody) ? fromBody : undefined);
    const code = bodyField(reply, "code");
    return {
      status: res.status,
      body: reply,
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      ...(typeof code === "string" ? { code } : {}),
    };
  };
}

type Pause = { order: number; until: number; status: number; body: unknown; code?: string };

/**
 * Stops calling Brutus while it is refusing. After a 429 no call is made for Retry-After seconds
 * (30 when it is missing, five minutes at most); after a 402, or a 403 with the code
 * `spend_ceiling`, for ten minutes. A call made during the pause gets the same status and body
 * back without touching the network, so each caller falls back exactly as it does on the
 * refusal itself. A 2xx ends the pause. Other answers (400, 404, another 403, 5xx) and thrown
 * errors pass through and never pause.
 *
 * Kept per API key, in this process's memory: it is a courtesy to Brutus, which stays the one
 * that enforces the limits, and it is gone on restart. One line is logged when a pause starts.
 */
export function withBrutusPause(
  transport: Transport,
  opts: { now?: () => number; warn?: (message: string) => void } = {},
): Transport {
  const now = opts.now ?? Date.now;
  const warn = opts.warn ?? ((message: string) => void process.stderr.write(`${message}\n`));
  const pauses = new Map<string, Pause>();
  // Calls and pauses are numbered in the order they start: the clock alone cannot tell a call
  // that set off before a pause from one made after it in the same millisecond.
  let order = 0;

  const current = (apiKey: string): Pause | undefined => {
    const pause = pauses.get(apiKey);
    if (pause && now() >= pause.until) {
      pauses.delete(apiKey);
      return undefined;
    }
    return pause;
  };

  return async (call) => {
    const active = current(call.apiKey);
    if (active) {
      return {
        status: active.status,
        body: active.body,
        retryAfterSeconds: Math.ceil((active.until - now()) / 1000),
        ...(active.code === undefined ? {} : { code: active.code }),
      };
    }

    const started = (order += 1);
    const res = await transport(call);
    const bodyCode = bodyField(res.body, "code");
    const code = res.code ?? (typeof bodyCode === "string" ? bodyCode : undefined);

    if (res.status >= 200 && res.status < 300) {
      // A success that set off before the pause began says nothing about now: leave the pause.
      const pause = pauses.get(call.apiKey);
      if (pause && started > pause.order) pauses.delete(call.apiKey);
      return res;
    }

    let seconds: number | undefined;
    if (res.status === 429) {
      const fromBody = bodyField(res.body, "retryAfter");
      const asked = isSeconds(res.retryAfterSeconds)
        ? res.retryAfterSeconds
        : isSeconds(fromBody)
          ? fromBody
          : 0;
      seconds = Math.min(
        asked > 0 ? asked : BRUTUS_PAUSE_DEFAULT_SECONDS,
        BRUTUS_PAUSE_MAX_SECONDS,
      );
    } else if (res.status === 402 || (res.status === 403 && code === BRUTUS_SPEND_CEILING_CODE)) {
      seconds = BRUTUS_PAUSE_REFUSED_SECONDS;
    }
    if (seconds === undefined) return res;

    const alreadyPaused = current(call.apiKey) !== undefined;
    const at = now();
    pauses.set(call.apiKey, {
      order: (order += 1),
      until: at + seconds * 1000,
      status: res.status,
      body: res.body,
      ...(code === undefined ? {} : { code }),
    });
    if (!alreadyPaused) {
      const said = bodyField(res.body, "error");
      warn(
        `[llm] Brutus calls paused for ${seconds} s: Brutus answered ${res.status}` +
          (code ? ` (${code})` : "") +
          (typeof said === "string" ? `: ${said.slice(0, 200)}` : ""),
      );
    }
    return res;
  };
}
