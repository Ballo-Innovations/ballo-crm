// leadgen module - the lead webhook receiver (E13-05): GET and POST
// /api/v1/webhooks/leads/<source>. The route adds the rate limit and the body size check; this
// file takes the call and its dependencies as arguments so it is tested against a real database.
//
// Order for every call: find the source, find the secret it is checked with, check the signature,
// and only then read the body, find the organisation(s) and write. A call that cannot be proved
// genuine, or names no organisation we know, gets the same 401 and writes nothing (spec
// section 7). A source with no secret answers 503 "not set up".

import "server-only";

import { db } from "@/lib/db";
import { getLeadWebhookEnv } from "@/lib/env";
import { organisationAccessFor, organisationIdForSlug, organisationPlan } from "@/lib/organisation";
import { webhookRefusal } from "@/lib/organisation-access";
import { planIncludesLeadSource } from "@/lib/plans";
import { tenantDb } from "@/lib/tenant-db";
import { prismaLogWriter, toJson } from "@/modules/integrations/log";
import { handleMessagingEvent } from "@/modules/integrations/webhook";
import { prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { runWhatsAppBot } from "@/modules/whatsapp/bot-store";
import { cloudWebhookEvents } from "@/modules/whatsapp/service";
import { openValue } from "@/modules/integrations/webhook-secrets/service";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import type { IntakeItem, IntakeOutcome } from "@/modules/pipeline/intake/types";

import { ensureLeadSources, itemWithRef } from "../runner";
import { runError, tallyOutcomes, ZERO_COUNTS, type RunCounts } from "../service";
import { sourceDefinition } from "../sources/registry";
import type { AnySourceDefinition, WebhookSpec } from "../sources/types";
import { META_WEBHOOK } from "../sources/webhook-presets";
import type { Steps } from "../steps/types";
import {
  challengeAnswer,
  leadSecretContext,
  routePlatformCallback,
  servedByReceiver,
  type RoutedDelivery,
  verifyCall,
  webhookSpecFor,
} from "./service";
import {
  LEAD_WEBHOOK_LOG_ADAPTER,
  META_HUB,
  NOT_SET_UP_BODY,
  UNAUTHENTICATED_BODY,
  type LeadWebhookLogStatus,
  type LeadWebhookResponse,
} from "./types";

/** The environment side of the receiver. */
export type LeadWebhookConfig = {
  /** LEADGEN_ENCRYPTION_KEY: without it no organisation's secret can be read (503). */
  key: string | undefined;
  metaAppSecret: string | undefined;
  metaVerifyToken: string | undefined;
  tiktokAppSecret: string | undefined;
};

/** From the environment; when the lead webhook variables are invalid, nothing verifies. */
export function leadWebhookConfig(): LeadWebhookConfig {
  try {
    const env = getLeadWebhookEnv();
    return {
      key: env.LEADGEN_ENCRYPTION_KEY,
      metaAppSecret: env.META_APP_SECRET,
      metaVerifyToken: env.META_VERIFY_TOKEN,
      tiktokAppSecret: env.TIKTOK_APP_SECRET,
    };
  } catch {
    return {
      key: undefined,
      metaAppSecret: undefined,
      metaVerifyToken: undefined,
      tiktokAppSecret: undefined,
    };
  }
}

/** Replaceable parts, for tests. The route uses the defaults. */
export type LeadWebhookDeps = {
  definition: (key: string) => AnySourceDefinition | undefined;
  config: () => LeadWebhookConfig;
  now: () => Date;
  steps?: Steps;
};

const DEFAULT_DEPS: LeadWebhookDeps = {
  definition: sourceDefinition,
  config: leadWebhookConfig,
  now: () => new Date(),
};

export type LeadWebhookCall = {
  method: "GET" | "POST";
  /** The `[source]` segment: a source key, or `meta` for the Meta app's one callback. */
  source: string;
  query: URLSearchParams;
  headers: { get(name: string): string | null };
  rawBody: string;
};

const unauthenticated = (): LeadWebhookResponse => ({ status: 401, body: UNAUTHENTICATED_BODY });
const notSetUp = (): LeadWebhookResponse => ({ status: 503, body: NOT_SET_UP_BODY });
const notFound = (): LeadWebhookResponse => ({
  status: 404,
  body: { error: { code: "NOT_FOUND", message: "There is no lead webhook at this address." } },
});

/** The receiver's settings for an address: a served source, or the Meta hub. */
function resolveAddress(
  source: string,
  deps: LeadWebhookDeps,
): { key: string; spec: WebhookSpec } | null {
  if (source === META_HUB) return { key: META_HUB, spec: META_WEBHOOK.page };
  const def = deps.definition(source);
  if (!def || !servedByReceiver(def)) return null;
  return { key: def.key, spec: webhookSpecFor(def) };
}

/**
 * The organisation's own secret for the source, in clear: "none" when it has none, "unreadable"
 * when it cannot be decrypted with the server's key (both answer 503).
 */
export async function leadSourceSecret(
  organisationId: string,
  key: string,
  encryptionKey: string | undefined,
): Promise<string | "none" | "unreadable"> {
  const row = await tenantDb(organisationId).leadSource.findFirst({
    where: { key },
    select: { secret: true },
  });
  if (!row?.secret) return "none";
  if (!encryptionKey) return "unreadable";
  return (
    openValue(row.secret, encryptionKey, leadSecretContext(organisationId, key)) ?? "unreadable"
  );
}

/** One call to the receiver. Never throws for a caller's mistake; a database failure rejects. */
export async function handleLeadWebhook(
  call: LeadWebhookCall,
  overrides: Partial<LeadWebhookDeps> = {},
): Promise<LeadWebhookResponse> {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  const address = resolveAddress(call.source, deps);
  if (!address) return notFound();
  const config = deps.config();
  const { spec } = address;

  if (spec.tenancy.kind === "org-slug") {
    const organisationId = await organisationIdForSlug(call.query.get("org"));
    if (!organisationId) return unauthenticated();
    const secret = await leadSourceSecret(organisationId, address.key, config.key);
    if (secret === "none" || secret === "unreadable") return notSetUp();
    if (call.method === "GET") return challenge(call.query, [secret]);
    const now = deps.now();
    const signed = verifyCall(spec.verifier, [secret], {
      rawBody: call.rawBody,
      headers: call.headers,
      nowSeconds: Math.floor(now.getTime() / 1000),
    });
    if (!signed) return unauthenticated();
    const refusal = webhookRefusal(await organisationAccessFor(organisationId, now));
    if (refusal) return refusal;
    const def = deps.definition(address.key);
    if (!def) return notFound();
    const payload = parseBody(call.rawBody);
    const out = await deliver(organisationId, def, payload, { now, steps: deps.steps });
    return answer([out]);
  }

  // A platform-wide app: one secret for every organisation, the account id names which.
  const app = spec.tenancy.app;
  const appSecret = app === "META" ? config.metaAppSecret : config.tiktokAppSecret;
  if (call.method === "GET") {
    if (spec.verifier.kind !== "meta") return unauthenticated();
    if (!config.metaVerifyToken) return notSetUp();
    return challenge(call.query, [config.metaVerifyToken]);
  }
  if (!appSecret) return notSetUp();
  const now = deps.now();
  const signed = verifyCall(spec.verifier, [appSecret], {
    rawBody: call.rawBody,
    headers: call.headers,
    nowSeconds: Math.floor(now.getTime() / 1000),
  });
  if (!signed) return unauthenticated();
  const payload = parseBody(call.rawBody);
  const routed = routePlatformCallback(app, payload, address.key);
  const owners = await ownersOf(routed.deliveries);
  if (!owners.size) return unauthenticated();

  // Each organisation gets only its own part; one that may not write is skipped.
  const outcomes: Delivered[] = [];
  let refused: LeadWebhookResponse | null = null;
  for (const [organisationId, deliveries] of owners) {
    const refusal = webhookRefusal(await organisationAccessFor(organisationId, now));
    if (refusal) {
      refused ??= refusal;
      continue;
    }
    for (const d of deliveries) {
      // WhatsApp on the organisation's own sending number: replies go to the inbox (unknown
      // senders still become leads there) and receipts update the sent message.
      if (d.provider === "WHATSAPP" && (await toOwnNumberInbox(organisationId, d.payload, now))) {
        outcomes.push({ status: "OK", counts: { ...ZERO_COUNTS }, reason: null });
        continue;
      }
      const def = deps.definition(d.source);
      if (!def) continue;
      outcomes.push(await deliver(organisationId, def, d.payload, { now, steps: deps.steps }));
    }
  }
  if (!outcomes.length) return refused ?? unauthenticated();
  return answer(outcomes);
}

/**
 * Hands a WhatsApp webhook for the organisation's own sending number to the inbox. False when
 * none of its numbers is the organisation's sending number (a business account connected for
 * lead capture only): the lead source reads it then.
 */
async function toOwnNumberInbox(
  organisationId: string,
  payload: unknown,
  now: Date,
): Promise<boolean> {
  const groups = cloudWebhookEvents(payload);
  if (!groups.length) return false;
  const senders = new Set(
    (
      await tenantDb(organisationId).channelConnection.findMany({
        where: { provider: "WHATSAPP", phoneNumberId: { not: null } },
        select: { phoneNumberId: true },
      })
    ).map((r) => r.phoneNumberId),
  );
  const mine = groups.filter((g) => senders.has(g.phoneNumberId));
  if (!mine.length) return false;
  const store = prismaWebhookStore(organisationId);
  const log = prismaLogWriter(organisationId);
  for (const g of mine)
    for (const event of g.events) {
      const out = await handleMessagingEvent(event, {
        store,
        log,
        now: () => now,
        source: "meta-whatsapp",
      });
      // The auto-reply bot answers a new message (not a provider retry).
      if (event.type === "reply" && out.duplicate !== true)
        await runWhatsAppBot(organisationId, {
          from: event.from,
          body: event.body,
          at: event.at ? new Date(event.at) : now,
        });
    }
  return true;
}

function challenge(query: URLSearchParams, tokens: string[]): LeadWebhookResponse {
  const echo = challengeAnswer(query, tokens);
  return echo === null
    ? unauthenticated()
    : { status: 200, body: null, text: echo, headers: { "content-type": "text/plain" } };
}

function parseBody(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * The organisation that connected each delivery's account (ChannelConnection, unique per
 * provider across the platform). A platform lookup like `organisationIdForSlug`: everything
 * after it goes through that organisation's tenant client. A disconnected account, or one whose
 * organisation is suspended, owns nothing.
 */
async function ownersOf(
  deliveries: readonly RoutedDelivery[],
): Promise<Map<string, RoutedDelivery[]>> {
  const out = new Map<string, RoutedDelivery[]>();
  if (!deliveries.length) return out;
  const rows = await db.channelConnection.findMany({
    where: {
      OR: deliveries.map((d) => ({ provider: d.provider, externalAccountId: d.accountId })),
      status: { not: "DISCONNECTED" },
      organisation: { status: { not: "SUSPENDED" } },
    },
    select: { organisationId: true, provider: true, externalAccountId: true },
  });
  const owner = new Map(
    rows.map((r) => [`${r.provider}:${r.externalAccountId}`, r.organisationId]),
  );
  for (const d of deliveries) {
    const organisationId = owner.get(`${d.provider}:${d.accountId}`);
    if (!organisationId) continue;
    out.set(organisationId, [...(out.get(organisationId) ?? []), d]);
  }
  return out;
}

type Delivered = { status: LeadWebhookLogStatus; counts: RunCounts; reason: string | null };

/** The HTTP answer for what the deliveries did. */
function answer(outcomes: readonly Delivered[]): LeadWebhookResponse {
  const counts = outcomes.reduce<RunCounts>(
    (sum, o) => {
      const next = { ...sum };
      for (const k of Object.keys(sum) as (keyof RunCounts)[]) next[k] += o.counts[k];
      return next;
    },
    { ...ZERO_COUNTS },
  );
  if (outcomes.every((o) => o.status === "REJECTED")) {
    return {
      status: 400,
      body: {
        error: {
          code: "VALIDATION",
          message: outcomes[0]?.reason ?? "The payload could not be read.",
        },
      },
    };
  }
  const ingested = outcomes.some((o) => o.status === "OK");
  return {
    status: ingested ? 200 : 202,
    body: {
      data: {
        ...counts,
        ...(ingested ? {} : { ingested: 0, reason: outcomes[0]?.reason ?? null }),
      },
    },
  };
}

const REASON: Record<Exclude<LeadWebhookLogStatus, "OK" | "REJECTED">, string> = {
  NOT_BUILT: "Verified, but this source is not built yet: nothing was ingested.",
  DISABLED: "Verified, but this source is switched off: nothing was ingested.",
  NEEDS_UPGRADE:
    "Verified, but this source is not in the organisation's plan: nothing was ingested.",
};

/**
 * One verified delivery to one organisation: the source's parse, then ingestLead for every item
 * (a provider retry carries the same message id, or the same content, so it is a DUPLICATE).
 * Always writes one IntegrationLog row, and a LeadSourceRun when items were ingested.
 */
async function deliver(
  organisationId: string,
  def: AnySourceDefinition,
  payload: unknown,
  opts: { now: Date; steps?: Steps },
): Promise<Delivered> {
  const tdb = tenantDb(organisationId);
  const log = (status: LeadWebhookLogStatus, extra: Record<string, unknown>) =>
    tdb.integrationLog.create({
      data: {
        adapter: LEAD_WEBHOOK_LOG_ADAPTER,
        direction: "IN",
        status,
        payload: toJson({ op: `webhook.${def.key}`, source: def.key, ...extra }),
      },
      select: { id: true },
    });
  const skip = async (status: Exclude<LeadWebhookLogStatus, "OK" | "REJECTED">) => {
    await log(status, { reason: REASON[status] });
    return { status, counts: { ...ZERO_COUNTS }, reason: REASON[status] };
  };

  let row = await tdb.leadSource.findFirst({ where: { key: def.key } });
  if (!row) {
    await ensureLeadSources(tdb);
    row = await tdb.leadSource.findFirst({ where: { key: def.key } });
  }
  const loaded = def.built ? await def.load?.() : undefined;
  if (!loaded?.parse || !row) return skip("NOT_BUILT");
  const plan = await organisationPlan(organisationId);
  if (!plan || !planIncludesLeadSource(plan, def.plan)) return skip("NEEDS_UPGRADE");
  if (!row.enabled) return skip("DISABLED");

  let items: readonly IntakeItem[];
  try {
    const config = def.configSchema.parse(row.config ?? {});
    items = loaded.parse(payload, { organisationId, config, now: opts.now });
  } catch (err) {
    const reason = `The payload could not be read: ${runError(err)}`;
    await log("REJECTED", { reason });
    return { status: "REJECTED", counts: { ...ZERO_COUNTS }, reason };
  }

  const run = await tdb.leadSourceRun.create({
    data: { sourceId: row.id, sourceKey: def.key, startedAt: opts.now },
  });
  const outcomes: (IntakeOutcome | "FAILED")[] = [];
  for (const raw of items) {
    try {
      const item = await itemWithRef(def.key, { ...raw, sourceKey: raw.sourceKey ?? def.key });
      outcomes.push(
        await ingestLead(item, { actor: null, organisationId, now: opts.now, steps: opts.steps }),
      );
    } catch {
      outcomes.push("FAILED");
    }
  }
  const counts = tallyOutcomes(items.length, outcomes);
  await tdb.leadSourceRun.update({
    where: { id: run.id },
    data: { ...counts, status: "OK", finishedAt: new Date() },
  });
  await tdb.leadSource.update({
    where: { id: row.id },
    data: { lastRunAt: opts.now, lastStatus: "OK" },
  });
  const summary = `${counts.fetched} item${counts.fetched === 1 ? "" : "s"}: ${counts.created} new, ${counts.suggested} suggested, ${counts.duplicate} duplicate`;
  await log("OK", { runId: run.id, counts, summary });
  return { status: "OK", counts, reason: null };
}
