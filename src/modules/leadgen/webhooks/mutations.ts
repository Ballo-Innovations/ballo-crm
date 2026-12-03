// leadgen module - the lead webhook receiver (E13-05): writes from Settings, Integrations. Order
// per AGENTS.md: role check -> zod parse -> withAudit. A source secret is shown once, when made.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createFetchHttpClient } from "@/modules/integrations/http";
import type { HttpClient } from "@/modules/integrations/types";
import { sealValue } from "@/modules/integrations/webhook-secrets/service";

import { ensureLeadSources } from "../runner";
import { sourceDefinition } from "../sources/registry";
import type { AnySourceDefinition } from "../sources/types";
import {
  handleLeadWebhook,
  leadSourceSecret,
  leadWebhookConfig,
  type LeadWebhookConfig,
  type LeadWebhookDeps,
} from "./handler";
import {
  leadSecretContext,
  newLeadSourceSecret,
  samplePayload,
  servedByReceiver,
  signCall,
  webhookSpecFor,
} from "./service";
import { leadSourceKeySchema, META_HUB } from "./types";

function servedSource(key: string): AnySourceDefinition {
  const def = sourceDefinition(key);
  if (!def || !servedByReceiver(def)) {
    throw new AppError("NOT_FOUND", "That lead source has no webhook.");
  }
  return def;
}

/**
 * Makes (or replaces) the organisation's own secret for a webhook source (ADMIN only). Returns
 * it in clear: the only time it is shown. From then on that source's calls for this organisation
 * are verified with it alone. A platform app's sources (Meta, TikTok) have no own secret.
 */
export async function generateLeadSourceSecret(
  actor: SessionUser,
  raw: unknown,
  deps: { config?: LeadWebhookConfig; now?: Date } = {},
): Promise<{ key: string; secret: string }> {
  assertCan(actor, "admin.manage");
  const { key } = parseInput(leadSourceKeySchema, raw);
  const def = servedSource(key);
  if (webhookSpecFor(def).tenancy.kind !== "org-slug") {
    throw new AppError(
      "VALIDATION",
      `${def.label} is verified with the platform app's own secret.`,
    );
  }
  const config = deps.config ?? leadWebhookConfig();
  if (!config.key) {
    throw new AppError(
      "VALIDATION",
      "Lead source secrets can't be stored on this server yet. Ask the platform team to set LEADGEN_ENCRYPTION_KEY.",
    );
  }
  const organisationId = actor.organisationId;
  const db = tenantDb(organisationId);
  await ensureLeadSources(db);
  const row = await db.leadSource.findFirstOrThrow({
    where: { key },
    select: { id: true, secret: true },
  });
  const secret = newLeadSourceSecret();
  const box = sealValue(secret, config.key, leadSecretContext(organisationId, key));
  const at = (deps.now ?? new Date()).toISOString();
  await withAudit(
    {
      actor,
      entity: "LeadSource",
      entityId: row.id,
      action: "UPDATE",
      before: { key, secret: row.secret ? "set" : "none" },
      after: { key, secret: `made ${at}` },
    },
    () =>
      db.leadSource.update({ where: { id: row.id }, data: { secret: box }, select: { id: true } }),
  );
  return { key, secret };
}

export type TestWebhookResult = {
  /** The HTTP status the receiver answered. */
  status: number;
  /** True when the call was verified and accepted (200 or 202). */
  accepted: boolean;
  message: string;
};

export type TestWebhookDeps = {
  config?: LeadWebhookConfig;
  http?: HttpClient;
  mode?: "mock" | "live";
  integrationsUrl?: string;
  receiver?: Partial<LeadWebhookDeps>;
  now?: Date;
};

/** The source's fixtures as mock-integrations serves them, or the ones in the app. */
async function feedFixtures(
  def: AnySourceDefinition,
  deps: TestWebhookDeps,
): Promise<Readonly<Record<string, unknown>>> {
  let mode = deps.mode;
  let base = deps.integrationsUrl;
  if (!mode || !base) {
    try {
      const env = getEnv();
      mode ??= env.INTEGRATION_MODE;
      base ??= env.INTEGRATIONS_URL;
    } catch {
      return def.fixtures;
    }
  }
  if (mode !== "mock") return def.fixtures;
  try {
    const http = deps.http ?? createFetchHttpClient();
    const res = await http({
      method: "GET",
      url: `${base.replace(/\/+$/, "")}/leadgen/feeds/${encodeURIComponent(def.key)}`,
      timeoutMs: 3_000,
    });
    const body = res.body as { fixtures?: unknown } | null;
    if (res.status === 200 && body && typeof body.fixtures === "object" && body.fixtures !== null) {
      return body.fixtures as Record<string, unknown>;
    }
  } catch {
    // mock-integrations is down: the fixtures in the app are the same files.
  }
  return def.fixtures;
}

function headersOf(h: Record<string, string>): { get(name: string): string | null } {
  const lower = new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name) => lower.get(name.toLowerCase()) ?? null };
}

/**
 * The Integrations tab's "Send test webhook" (ADMIN only): a sample call for the source, from its
 * fixtures, signed exactly as the provider signs, through the real receiver. It is verified,
 * logged on the integration log and ingested like any other call. Nothing leaves the server.
 */
export async function sendTestLeadWebhook(
  actor: SessionUser,
  raw: unknown,
  deps: TestWebhookDeps = {},
): Promise<TestWebhookResult> {
  assertCan(actor, "admin.manage");
  const { key } = parseInput(leadSourceKeySchema, raw);
  const def = servedSource(key);
  const spec = webhookSpecFor(def);
  const config = deps.config ?? leadWebhookConfig();
  const now = deps.now ?? new Date();
  const organisationId = actor.organisationId;
  const tdb = tenantDb(organisationId);

  let secret: string;
  let accountId: string | null = null;
  let address = key;
  const query = new URLSearchParams();
  if (spec.tenancy.kind === "org-slug") {
    const own = await leadSourceSecret(organisationId, key, config.key);
    if (own === "none" || own === "unreadable") {
      throw new AppError("VALIDATION", `Make a secret for ${def.label} first.`);
    }
    secret = own;
    const org = await tdb.organisation.findUniqueOrThrow({
      where: { id: organisationId },
      select: { slug: true },
    });
    query.set("org", org.slug);
  } else {
    const app = spec.tenancy.app;
    const appSecret = app === "META" ? config.metaAppSecret : config.tiktokAppSecret;
    if (!appSecret) {
      throw new AppError(
        "VALIDATION",
        `The ${app === "META" ? "Meta" : "TikTok"} app isn't set up on this server yet, so its webhook answers "not set up".`,
      );
    }
    secret = appSecret;
    const connection = await tdb.channelConnection.findFirst({
      where: { provider: spec.tenancy.provider, status: { not: "DISCONNECTED" } },
      select: { externalAccountId: true },
      orderBy: { createdAt: "asc" },
    });
    if (!connection) {
      throw new AppError("VALIDATION", `Connect a ${def.label} account first.`);
    }
    accountId = connection.externalAccountId;
    if (app === "META") address = META_HUB;
  }

  const fixtures = await feedFixtures(def, deps);
  const nonce = `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const payload = samplePayload(key, spec, { accountId, nonce, now, fixtures });
  const signed = signCall(spec.verifier, secret, payload, Math.floor(now.getTime() / 1000));
  const res = await handleLeadWebhook(
    {
      method: "POST",
      source: address,
      query,
      headers: headersOf(signed.headers),
      rawBody: signed.rawBody,
    },
    { config: () => config, now: () => now, ...deps.receiver },
  );
  return {
    status: res.status,
    accepted: res.status === 200 || res.status === 202,
    message: describe(res),
  };
}

function describe(res: { status: number; body: unknown }): string {
  const body = (res.body ?? {}) as {
    data?: { fetched?: number; created?: number; duplicate?: number; reason?: string | null };
    error?: { message?: string };
  };
  if (res.status === 200) {
    const d = body.data ?? {};
    return `Received and verified: ${d.fetched ?? 0} item(s), ${d.created ?? 0} new lead(s), ${d.duplicate ?? 0} duplicate(s).`;
  }
  if (res.status === 202) return body.data?.reason ?? "Received and verified.";
  return body.error?.message ?? `The receiver answered ${res.status}.`;
}
