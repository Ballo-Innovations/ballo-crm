// integrations module - the lead engine's page fetcher (E13-07). Public pages only: obeys
// robots.txt, refuses blocked networks and private addresses (checked on every hop and pinned for
// the connection, so DNS cannot be switched between the check and the request), throttles per
// host with a global concurrency cap, and caps time, size and redirects. Reads HTML, plain text
// and PDF. Every call writes one IntegrationLog row and nothing here ever throws.

import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";

import { prismaLogWriter } from "../log";
import { LOG_DIRECTION, LOG_STATUS, WEB_LOG_ADAPTER, type IntegrationLogWriter } from "../types";
import { pdfToText } from "./pdf";
import {
  checkFetchUrl,
  CLIENT_NAME,
  contentHash,
  createHostThrottle,
  extractTitle,
  htmlToText,
  isPrivateAddress,
  parseRobots,
  robotsAllows,
  type Robots,
} from "./service";
import type { FetchedPage, FetchRefusal, FetchResult } from "./types";

export const USER_AGENT = `${CLIENT_NAME}/1.0 (+https://ballocrm.com/bot)`;

export type PageFetcherDeps = {
  /** Host name to IP addresses. */
  resolve: (host: string) => Promise<string[]>;
  log: IntegrationLogWriter;
  now: () => Date;
  /** Milliseconds, for the throttle. */
  clock: () => number;
  sleep: (ms: number) => Promise<void>;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  /** Minimum gap between two requests to the same host. */
  minIntervalMs: number;
  /** Requests in flight at once, across every host. */
  maxConcurrent: number;
  robotsTtlMs: number;
  /**
   * False only for a feed the user gave us themselves (their calendar's private link): robots.txt
   * is for crawlers. Every other check (addresses, size, time, redirects) still applies.
   */
  obeyRobots: boolean;
  /** Only for tests against a local server. Never set in the app. */
  allowPrivateAddresses: boolean;
};

const DEFAULTS: PageFetcherDeps = {
  resolve: async (host) => (await dnsLookup(host, { all: true })).map((a) => a.address),
  // No organisation, no row: the app's `fetchPage` passes each caller's own writer (ADR-005).
  log: async () => {
    throw new Error("A page fetch is logged for an organisation.");
  },
  now: () => new Date(),
  clock: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs: 15_000,
  maxBytes: 10 * 1024 * 1024,
  maxRedirects: 5,
  minIntervalMs: 2_000,
  maxConcurrent: 4,
  robotsTtlMs: 24 * 60 * 60 * 1000,
  obeyRobots: true,
  allowPrivateAddresses: false,
};

type Raw = { status: number; headers: IncomingMessage["headers"]; body: Buffer; url: URL };
type Step<T> = { ok: true; value: T } | { ok: false; reason: FetchRefusal; httpStatus?: number };

class Refused extends Error {
  constructor(readonly reason: FetchRefusal) {
    super(reason);
  }
}

function semaphore(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}

function kindOf(contentType: string | undefined, body: Buffer): FetchedPage["kind"] | null {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (type === "application/pdf") return "pdf";
  if (type === "text/html" || type === "application/xhtml+xml") return "html";
  if (type === "text/plain" || type === "text/calendar") return "text";
  if (type) return null;
  const head = body.subarray(0, 512).toString("latin1").trimStart();
  if (head.startsWith("%PDF-")) return "pdf";
  if (head.startsWith("<")) return "html";
  return null;
}

function decode(body: Buffer, contentType: string | undefined): string {
  const charset = /charset=([^;]+)/i
    .exec(contentType ?? "")?.[1]
    ?.trim()
    .replace(/"/g, "");
  try {
    return new TextDecoder(charset || "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** `log` overrides the fetcher's own writer for this one call (the caller's organisation). */
export type FetchPage = (url: string, log?: IntegrationLogWriter) => Promise<FetchResult>;

/** Builds a fetcher; the app uses the default instance, `fetchPage`, below. */
export function createPageFetcher(overrides: Partial<PageFetcherDeps> = {}): FetchPage {
  const deps: PageFetcherDeps = { ...DEFAULTS, ...overrides };
  const throttle = createHostThrottle({ minIntervalMs: deps.minIntervalMs });
  const limit = semaphore(deps.maxConcurrent);
  const robotsCache = new Map<string, { robots: Robots | "deny"; at: number }>();

  /** One GET to an already checked address, with the time and size caps. */
  function requestOnce(url: URL, addresses: string[]): Promise<Raw> {
    // Connect only to the addresses that were checked (no second DNS lookup).
    const lookup: LookupFunction = (_host, options, callback) => {
      const list = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
      if (options.all) callback(null, list);
      else callback(null, list[0]!.address, list[0]!.family);
    };
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const req = send(
        url,
        {
          method: "GET",
          lookup,
          headers: {
            "user-agent": USER_AGENT,
            accept: "text/html,application/xhtml+xml,text/plain,application/pdf;q=0.9,*/*;q=0.1",
            "accept-encoding": "identity",
          },
        },
        (res) => {
          const declared = Number(res.headers["content-length"] ?? 0);
          if (declared > deps.maxBytes) {
            res.destroy();
            return reject(new Refused("TOO_LARGE"));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > deps.maxBytes) {
              res.destroy();
              reject(new Refused("TOO_LARGE"));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
              url,
            }),
          );
          res.on("error", reject);
        },
      );
      const timer = setTimeout(() => req.destroy(new Refused("TIMEOUT")), deps.timeoutMs);
      req.on("close", () => clearTimeout(timer));
      req.on("error", reject);
      req.end();
    });
  }

  async function addressesFor(url: URL): Promise<Step<string[]>> {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let addresses: string[];
    try {
      addresses = await deps.resolve(host);
    } catch {
      return { ok: false, reason: "NETWORK" };
    }
    if (addresses.length === 0) return { ok: false, reason: "NETWORK" };
    if (!deps.allowPrivateAddresses && addresses.some(isPrivateAddress)) {
      return { ok: false, reason: "PRIVATE_ADDRESS" };
    }
    return { ok: true, value: addresses };
  }

  async function robotsFor(url: URL): Promise<Robots | "deny"> {
    const cached = robotsCache.get(url.origin);
    if (cached && deps.clock() - cached.at < deps.robotsTtlMs) return cached.robots;
    const got = await get(new URL("/robots.txt", url.origin).toString(), false);
    let robots: Robots | "deny";
    if (got.ok && got.value.status < 300) robots = parseRobots(decode(got.value.body, undefined));
    // Missing (4xx) means no rules; unreachable or a server error means stay out (RFC 9309).
    else if (got.ok && got.value.status >= 400 && got.value.status < 500) robots = parseRobots("");
    else robots = "deny";
    robotsCache.set(url.origin, { robots, at: deps.clock() });
    return robots;
  }

  /** GET with every redirect hop checked again. */
  async function get(raw: string, checkRobots: boolean): Promise<Step<Raw>> {
    let current = raw;
    for (let hop = 0; hop <= deps.maxRedirects; hop += 1) {
      const check = checkFetchUrl(current);
      if (!check.ok) return check;
      const url = check.url;
      const addresses = await addressesFor(url);
      if (!addresses.ok) return addresses;
      if (checkRobots) {
        const robots = await robotsFor(url);
        if (robots === "deny" || !robotsAllows(robots, CLIENT_NAME, url.pathname + url.search)) {
          return { ok: false, reason: "ROBOTS" };
        }
      }
      const startAt = throttle.reserve(url.host, deps.clock());
      const wait = startAt - deps.clock();
      if (wait > 0) await deps.sleep(wait);
      let res: Raw;
      try {
        res = await limit(() => requestOnce(url, addresses.value));
      } catch (err) {
        return { ok: false, reason: err instanceof Refused ? err.reason : "NETWORK" };
      }
      const location = res.headers.location;
      if (res.status >= 300 && res.status < 400 && location) {
        current = new URL(location, url).toString();
        continue;
      }
      return { ok: true, value: res };
    }
    return { ok: false, reason: "TOO_MANY_REDIRECTS" };
  }

  async function read(
    url: string,
  ): Promise<{ result: FetchResult; meta: Record<string, unknown> }> {
    const got = await get(url, deps.obeyRobots);
    if (!got.ok) return { result: { ok: false, reason: got.reason }, meta: {} };
    const res = got.value;
    const meta = { finalUrl: res.url.toString(), httpStatus: res.status, bytes: res.body.length };
    if (res.status >= 400) return { result: { ok: false, reason: "HTTP_ERROR" }, meta };
    const contentType = res.headers["content-type"];
    const kind = kindOf(contentType, res.body);
    if (!kind) return { result: { ok: false, reason: "UNSUPPORTED_TYPE" }, meta };

    let text: string;
    let title: string | null = null;
    if (kind === "pdf") {
      try {
        text = await pdfToText(res.body);
      } catch {
        return { result: { ok: false, reason: "UNREADABLE" }, meta: { ...meta, kind } };
      }
    } else {
      const decoded = decode(res.body, contentType);
      if (kind === "html") {
        title = extractTitle(decoded);
        text = htmlToText(decoded);
      } else {
        text = decoded.replace(/\r\n/g, "\n").trim();
      }
    }
    const page: FetchedPage = {
      url,
      finalUrl: res.url.toString(),
      kind,
      title,
      text,
      contentHash: contentHash(text),
      httpStatus: res.status,
      fetchedAt: deps.now(),
    };
    return { result: { ok: true, page }, meta: { ...meta, kind, chars: text.length } };
  }

  return async (url, log = deps.log) => {
    const started = deps.clock();
    let outcome: { result: FetchResult; meta: Record<string, unknown> };
    try {
      outcome = await read(url);
    } catch {
      outcome = { result: { ok: false, reason: "NETWORK" }, meta: {} };
    }
    const { result, meta } = outcome;
    try {
      await log({
        adapter: WEB_LOG_ADAPTER.fetch,
        direction: LOG_DIRECTION.out,
        status: result.ok ? LOG_STATUS.ok : LOG_STATUS.failed,
        payload: {
          op: "fetch",
          url,
          ...meta,
          ...(result.ok ? {} : { reason: result.reason }),
          durationMs: Math.max(0, deps.clock() - started),
        },
      });
    } catch {
      // Best effort: a lost log row must not fail the fetch.
    }
    return result;
  };
}

const appFetcher = createPageFetcher();

/**
 * The app's fetcher: one throttle, robots cache and concurrency cap per server process, shared
 * by every organisation; the log row goes to the organisation the fetch is for (ADR-005).
 */
export function fetchPage(organisationId: string, url: string): Promise<FetchResult> {
  return appFetcher(url, prismaLogWriter(organisationId));
}

const calendarFetcher = createPageFetcher({ obeyRobots: false, maxBytes: 5 * 1024 * 1024 });

/** A calendar feed (.ics) from a private link the user pasted; logged for their organisation. */
export function fetchCalendar(organisationId: string, url: string): Promise<FetchResult> {
  return calendarFetcher(url, prismaLogWriter(organisationId));
}
