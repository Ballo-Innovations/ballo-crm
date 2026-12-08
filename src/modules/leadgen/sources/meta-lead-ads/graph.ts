// leadgen source `meta-lead-ads` (E13-12): the Graph API adapter that reads one submitted form by
// its leadgen id. The mock reads `fixtures/leads.json` (keyed by leadgen id) and makes no network
// call; it is used in mock mode and in every test. The token comes from src/lib/env.ts.

import "server-only";

import { getEnv } from "@/lib/env";

import { graphLeadSchema, type GraphLead } from "./mapping";

/** A fetched lead, or why not and whether trying again later may work. */
export type FetchedLead =
  { ok: true; lead: GraphLead } | { ok: false; retry: boolean; error: string };

export type LeadAdsGraph = { fetchLead(leadgenId: string): Promise<FetchedLead> };

const DEFAULT_GRAPH_URL = "https://graph.facebook.com/v21.0";
const LEAD_FIELDS =
  "id,created_time,ad_id,ad_name,adset_name,campaign_name,form_id,platform,is_organic,field_data";
const TIMEOUT_MS = 10_000;
/** Graph error codes that are about the moment, not the request: try again on the next run. */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613]);

type GraphError = { message?: string; code?: number };

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function graphError(body: unknown): GraphError | null {
  const err = asRecord(asRecord(body)?.error);
  if (!err) return null;
  return {
    message: typeof err.message === "string" ? err.message : undefined,
    code: typeof err.code === "number" ? err.code : undefined,
  };
}

/** A reply (fixture or live) read as a lead, or the failure it reports. */
export function readGraphReply(body: unknown, status = 200): FetchedLead {
  const err = graphError(body);
  if (err || status >= 400) {
    const retry = status >= 500 || status === 429 || TRANSIENT_CODES.has(err?.code ?? -1);
    return { ok: false, retry, error: err?.message ?? `Graph API answered ${status}.` };
  }
  const parsed = graphLeadSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, retry: false, error: "The Graph API reply is not a lead." };
  }
  return { ok: true, lead: parsed.data };
}

/** Reads `fixtures.leads[<leadgen id>]`; an id it does not hold is not found. */
export function mockGraph(fixtures: Readonly<Record<string, unknown>>): LeadAdsGraph {
  const leads = asRecord(fixtures.leads) ?? {};
  return {
    async fetchLead(leadgenId) {
      const reply = leads[leadgenId];
      if (reply === undefined) {
        return { ok: false, retry: false, error: "No lead with this id in the fixtures." };
      }
      return readGraphReply(reply);
    },
  };
}

async function getJson(url: string, token: string): Promise<{ status: number; body: unknown }> {
  // The token goes in a header, never in the URL, so it is not written to any access log.
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body: unknown = await res.json().catch(() => null);
  return { status: res.status, body };
}

/** The live Graph API with a token: the lead, then its form's name (best effort). */
export function liveGraph(token: string, graphUrl: string): LeadAdsGraph {
  const base = graphUrl.replace(/\/+$/, "");
  return {
    async fetchLead(leadgenId) {
      try {
        const { status, body } = await getJson(
          `${base}/${encodeURIComponent(leadgenId)}?fields=${LEAD_FIELDS}`,
          token,
        );
        const read = readGraphReply(body, status);
        if (!read.ok || !read.lead.form_id) return read;
        const form = await getJson(
          `${base}/${encodeURIComponent(read.lead.form_id)}?fields=name`,
          token,
        ).catch(() => null);
        const name = asRecord(form?.body)?.name;
        return typeof name === "string"
          ? { ok: true, lead: { ...read.lead, form_name: name } }
          : read;
      } catch (err) {
        return {
          ok: false,
          retry: true,
          error: `The Graph API could not be reached: ${String(err)}`,
        };
      }
    },
  };
}

/** Live mode without a token: nothing is fetched, the id waits until the token is set. */
const NO_TOKEN: LeadAdsGraph = {
  async fetchLead() {
    return { ok: false, retry: true, error: "META_LEAD_ADS_TOKEN is not set." };
  },
};

/** The adapter for this run: the mock in mock mode, else the live API when a token is set. */
export function graphFor(
  mode: "mock" | "live",
  fixtures: Readonly<Record<string, unknown>>,
): LeadAdsGraph {
  if (mode === "mock") return mockGraph(fixtures);
  let env: { token?: string; url?: string } = {};
  try {
    const e = getEnv();
    env = { token: e.META_LEAD_ADS_TOKEN, url: e.META_GRAPH_URL };
  } catch {
    env = {};
  }
  return env.token ? liveGraph(env.token, env.url ?? DEFAULT_GRAPH_URL) : NO_TOKEN;
}
