// integrations module - per-organisation webhook secrets (E12-19): reads. The webhook routes ask
// `acceptedWebhookSecrets` which secrets verify a call; Settings lists `listWebhookSecrets`.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { getEnv, getWebhookEnv } from "@/lib/env";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { acceptedSecrets, webhookSecretView } from "./service";
import {
  WEBHOOK_KINDS,
  type StoredWebhookSecret,
  type WebhookKind,
  type WebhookSecretsTab,
} from "./types";

/** The environment side: the encryption key and the environment-wide secret per webhook. */
export type WebhookSecretConfig = {
  key: string | undefined;
  fallback: Record<WebhookKind, string | undefined>;
  appUrl: string;
};

/**
 * From the environment: only the webhook variables, so nothing unrelated can switch verification
 * off. If those are invalid, there is no key and no fallback: every call is 401.
 */
export function webhookSecretConfig(): WebhookSecretConfig {
  const appUrl = appUrlForDisplay();
  try {
    const env = getWebhookEnv();
    return {
      key: env.WEBHOOK_ENCRYPTION_KEY,
      fallback: { EMAIL_INBOUND: env.EMAIL_WEBHOOK_SECRET, BALLOADS: env.BALLOADS_WEBHOOK_SECRET },
      appUrl,
    };
  } catch {
    return { key: undefined, fallback: { EMAIL_INBOUND: undefined, BALLOADS: undefined }, appUrl };
  }
}

/** The app's address, only to show full webhook URLs; without it Settings shows the paths. */
function appUrlForDisplay(): string {
  try {
    return getEnv().NEXTAUTH_URL;
  } catch {
    return "";
  }
}

export type WebhookSecretDeps = { config?: WebhookSecretConfig; now?: Date };

const STORED = {
  kind: true,
  secret: true,
  previousSecret: true,
  previousValidUntil: true,
  rotatedAt: true,
} as const;

/**
 * The secrets a call to this organisation's webhook may be signed with now (see
 * `acceptedSecrets`): its own (and the one it replaced, during the overlap), or the
 * environment-wide one while it has none. Only this organisation's row is read.
 */
export async function acceptedWebhookSecrets(
  organisationId: string,
  kind: WebhookKind,
  deps: WebhookSecretDeps = {},
): Promise<string[]> {
  const config = deps.config ?? webhookSecretConfig();
  const row: StoredWebhookSecret | null = await tenantDb(organisationId).webhookSecret.findUnique({
    where: { organisationId_kind: { organisationId, kind } },
    select: STORED,
  });
  return acceptedSecrets(row, {
    organisationId,
    kind,
    key: config.key,
    fallback: config.fallback[kind],
    now: deps.now ?? new Date(),
  });
}

/** Settings, Integrations (admins only): each webhook, where its secret comes from, never the secret. */
export async function listWebhookSecrets(
  user: SessionUser,
  deps: WebhookSecretDeps = {},
): Promise<WebhookSecretsTab> {
  assertCan(user, "admin.manage");
  const config = deps.config ?? webhookSecretConfig();
  const now = deps.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const [org, rows] = await Promise.all([
    db.organisation.findUniqueOrThrow({
      where: { id: user.organisationId },
      select: { slug: true },
    }),
    db.webhookSecret.findMany({ select: STORED }),
  ]);
  return {
    canGenerate: config.key !== undefined,
    webhooks: WEBHOOK_KINDS.map((kind) =>
      webhookSecretView(kind, rows.find((r) => r.kind === kind) ?? null, {
        appUrl: config.appUrl,
        slug: org.slug,
        organisationId: user.organisationId,
        key: config.key,
        fallback: config.fallback[kind],
        now,
      }),
    ),
  };
}
