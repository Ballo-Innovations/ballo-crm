import { z } from "zod";

const blankToUndefined = (value: unknown) => (value === "" ? undefined : value);

const envSchema = z.object({
  APP_ENV: z.enum(["local", "dev", "stage", "prod"]).default("local"),
  // Scheduled jobs (nightly recompute). Blank = on for dev, stage and prod, off for local.
  JOBS_ENABLED: z.preprocess(blankToUndefined, z.enum(["true", "false"]).optional()),
  // The organisation BalloCRM's own "talk to sales" form writes its leads to (ADR-005).
  PLATFORM_ORG_SLUG: z.preprocess(blankToUndefined, z.string().min(1).default("ballo")),
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(32),
  NEXTAUTH_URL: z.string().url(),
  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  // Brutus AI hub: narratives and the copilot (ADR-006). Blank key = templates and rule-based answers.
  BRUTUS_API_URL: z.preprocess(blankToUndefined, z.string().url().optional()),
  BRUTUS_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  INTEGRATION_MODE: z.enum(["mock", "live"]).default("mock"),
  INTEGRATIONS_URL: z.string().url(),
  // Environment-wide webhook secrets (E12-19): they verify only organisations that have not made
  // their own in Settings yet. Blank = such an organisation's calls are refused (401).
  EMAIL_WEBHOOK_SECRET: z.preprocess(blankToUndefined, z.string().optional()),
  // BalloAds comms API (SMS, email): used only when INTEGRATION_MODE=live
  BALLOADS_API_URL: z.preprocess(blankToUndefined, z.string().url().optional()),
  BALLOADS_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  BALLOADS_WEBHOOK_SECRET: z.preprocess(blankToUndefined, z.string().optional()),
  // "true" lets a live BalloAds key (ba_live_...) send outside prod: real messages, real credits.
  // Off by default so a copied prod key never sends from dev or stage by accident.
  BALLOADS_ALLOW_LIVE: z.preprocess(blankToUndefined, z.enum(["true", "false"]).default("false")),
  // Lipila payments (E12-10), live mode only. URL: sandbox https://api.lipila.dev, production
  // https://blz.lipila.io (unverified, see the integrations spec). Blank = paying answers "not
  // configured" in live mode; mock mode uses mock-integrations and needs none of these. Outside
  // prod only a sandbox key (lsk_...) is accepted. The webhook secret verifies Lipila callbacks
  // (base64, Standard Webhooks style); blank = callbacks are only used as a hint to check status.
  LIPILA_API_URL: z.preprocess(blankToUndefined, z.string().url().optional()),
  LIPILA_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  LIPILA_WEBHOOK_SECRET: z.preprocess(blankToUndefined, z.string().optional()),
  // Lead engine web search (E13-07), live mode only: Brave first, Google Programmable Search as
  // the fallback. Blank keys = the fixture mock.
  BRAVE_SEARCH_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  GOOGLE_SEARCH_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  GOOGLE_SEARCH_ENGINE_ID: z.preprocess(blankToUndefined, z.string().optional()),
  // Lead engine (E13-02): encrypts lead source secrets and channel tokens at rest. 32+ characters,
  // different in every environment. Blank = connecting a channel is refused.
  LEADGEN_ENCRYPTION_KEY: z.preprocess(blankToUndefined, z.string().min(32).optional()),
  // Per-organisation webhook secrets (E12-19): encrypts them at rest (AES-256-GCM). 32+
  // characters, different in every environment, never changed once secrets exist (they would no
  // longer decrypt). Blank = organisations cannot make their own secret.
  WEBHOOK_ENCRYPTION_KEY: z.preprocess(blankToUndefined, z.string().min(32).optional()),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validated server environment. Server-only: every variable here is a secret or
 * server-side setting. Mirrors `.env.example` - add new variables to both.
 */
export function getEnv(): Env {
  return envSchema.parse(process.env);
}

const webhookEnvSchema = envSchema.pick({
  EMAIL_WEBHOOK_SECRET: true,
  BALLOADS_WEBHOOK_SECRET: true,
  WEBHOOK_ENCRYPTION_KEY: true,
});

/**
 * Only the variables that verify inbound webhooks (E12-19), checked by the same rules as
 * `getEnv`. Separate on purpose: an unrelated variable that is missing or wrong (storage, AI)
 * must not make every webhook call fail its signature check.
 */
export function getWebhookEnv(): z.infer<typeof webhookEnvSchema> {
  return webhookEnvSchema.parse(process.env);
}
