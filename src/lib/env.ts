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
  EMAIL_WEBHOOK_SECRET: z.string().min(1),
  // BalloAds comms API (SMS, email): used only when INTEGRATION_MODE=live
  BALLOADS_API_URL: z.preprocess(blankToUndefined, z.string().url().optional()),
  BALLOADS_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  BALLOADS_WEBHOOK_SECRET: z.preprocess(blankToUndefined, z.string().optional()),
  // Lead engine web search (E13-07), live mode only: Brave first, Google Programmable Search as
  // the fallback. Blank keys = the fixture mock.
  BRAVE_SEARCH_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  GOOGLE_SEARCH_API_KEY: z.preprocess(blankToUndefined, z.string().optional()),
  GOOGLE_SEARCH_ENGINE_ID: z.preprocess(blankToUndefined, z.string().optional()),
  // Lead engine (E13-02): encrypts lead source secrets and channel tokens at rest. 32+ characters,
  // different in every environment. Blank = connecting a channel is refused.
  LEADGEN_ENCRYPTION_KEY: z.preprocess(blankToUndefined, z.string().min(32).optional()),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validated server environment. Server-only: every variable here is a secret or
 * server-side setting. Mirrors `.env.example` - add new variables to both.
 */
export function getEnv(): Env {
  return envSchema.parse(process.env);
}
