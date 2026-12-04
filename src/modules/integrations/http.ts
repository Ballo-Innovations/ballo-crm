import { IntegrationError } from "./service";
import { DEFAULT_TIMEOUT_MS, type HttpClient } from "./types";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/**
 * JSON over `fetch` with a timeout. A timeout rejects with TIMEOUT, a network error with
 * NETWORK; any HTTP status resolves (the adapter decides what is an error). A non-JSON body
 * comes back as `{ text }`. Pass `fetchImpl` in tests so they never touch the network.
 */
export function createFetchHttpClient(
  fetchImpl: FetchLike = (i, init) => fetch(i, init),
): HttpClient {
  return async (req) => {
    const controller = new AbortController();
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const res = await fetchImpl(req.url, {
        method: req.method,
        headers: {
          accept: "application/json",
          ...(req.form
            ? { "content-type": "application/x-www-form-urlencoded" }
            : req.body === undefined
              ? {}
              : { "content-type": "application/json" }),
          ...req.headers,
        },
        body: req.form
          ? new URLSearchParams(req.form).toString()
          : req.body === undefined
            ? undefined
            : JSON.stringify(req.body),
        signal: controller.signal,
      });
      const text = await res.text();
      let body: unknown = null;
      if (text !== "") {
        try {
          body = JSON.parse(text);
        } catch {
          body = { text };
        }
      }
      return { status: res.status, body };
    } catch (err) {
      if (err instanceof IntegrationError) throw err;
      if (timedOut) throw new IntegrationError("TIMEOUT", `No response within ${timeoutMs} ms.`);
      const message = err instanceof Error ? err.message : String(err);
      throw new IntegrationError("NETWORK", message || "Network error.");
    } finally {
      clearTimeout(timer);
    }
  };
}
