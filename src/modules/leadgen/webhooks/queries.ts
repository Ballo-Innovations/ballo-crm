// leadgen module - the lead webhook receiver (E13-05): what Settings, Integrations shows. Each
// webhook source with its address, how it is signed and whether it is set up, and the OAuth
// providers with the accounts the organisation has connected. Never a secret or a token.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { openValue } from "@/modules/integrations/webhook-secrets/service";

import { channelConfig, listChannelProviders, type ChannelConfig } from "../channels/store";
import { SOURCES } from "../sources/registry";
import type { WebhookVerifier } from "../sources/types";
import { leadWebhookConfig, type LeadWebhookConfig } from "./handler";
import { leadSecretContext, servedByReceiver, webhookSpecFor } from "./service";
import {
  LEAD_WEBHOOK_PATH,
  META_HUB,
  type LeadWebhookState,
  type LeadWebhooksTab,
  type LeadWebhookView,
} from "./types";

export type LeadWebhookQueryDeps = {
  webhook?: LeadWebhookConfig;
  channels?: ChannelConfig;
};

/** How a verifier signs, in a few words for the admin. */
export function signingLabel(v: WebhookVerifier): string {
  switch (v.kind) {
    case "hmac-sha256":
      return `${v.header}: ${v.prefix}<HMAC-SHA256 of the body>`;
    case "meta":
      return "Meta app signature (X-Hub-Signature-256)";
    case "tiktok":
      return "TikTok app signature";
    case "body-key":
      return `the form's key in "${v.field}"`;
  }
}

/** Settings, Integrations (admins only): the organisation's lead webhooks and channels. */
export async function listLeadWebhooks(
  user: SessionUser,
  deps: LeadWebhookQueryDeps = {},
): Promise<LeadWebhooksTab> {
  assertCan(user, "admin.manage");
  const webhook = deps.webhook ?? leadWebhookConfig();
  const channels = deps.channels ?? channelConfig();
  const organisationId = user.organisationId;
  const tdb = tenantDb(organisationId);
  const [org, rows, connections, providers] = await Promise.all([
    tdb.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { slug: true } }),
    tdb.leadSource.findMany({ select: { key: true, secret: true } }),
    tdb.channelConnection.findMany({ select: { provider: true } }),
    listChannelProviders(organisationId, channels),
  ]);
  const connected = new Set(connections.map((c) => c.provider));
  const base = `${channels.appUrl}${LEAD_WEBHOOK_PATH}`;

  const webhooks = SOURCES.filter(servedByReceiver).map((def): LeadWebhookView => {
    const spec = webhookSpecFor(def);
    const box = rows.find((r) => r.key === def.key)?.secret ?? null;
    if (spec.tenancy.kind === "org-slug") {
      const readable =
        !!box &&
        !!webhook.key &&
        openValue(box, webhook.key, leadSecretContext(organisationId, def.key)) !== null;
      const state: LeadWebhookState =
        !box || !readable ? "NOT_SET_UP" : def.built ? "READY" : "NOT_BUILT";
      return {
        key: def.key,
        label: def.label,
        url: `${base}/${def.key}?org=${encodeURIComponent(org.slug)}`,
        signing: signingLabel(spec.verifier),
        state,
        ownSecret: true,
        built: def.built,
        hasSecret: !!box,
        unreadable: !!box && !readable,
      };
    }
    const app = spec.tenancy.app;
    const appReady = app === "META" ? !!webhook.metaAppSecret : !!webhook.tiktokAppSecret;
    const state: LeadWebhookState = !appReady
      ? "NOT_SET_UP"
      : !connected.has(spec.tenancy.provider)
        ? "NOT_CONNECTED"
        : def.built
          ? "READY"
          : "NOT_BUILT";
    return {
      key: def.key,
      label: def.label,
      url: `${base}/${app === "META" ? META_HUB : def.key}`,
      signing: signingLabel(spec.verifier),
      state,
      ownSecret: false,
      built: def.built,
      hasSecret: appReady,
      unreadable: false,
    };
  });

  return { webhooks, channels: providers, canStoreSecrets: !!webhook.key };
}
