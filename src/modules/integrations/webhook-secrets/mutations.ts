// integrations module - per-organisation webhook secrets (E12-19): writes. Order per AGENTS.md:
// role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { webhookSecretConfig, type WebhookSecretDeps } from "./queries";
import { encryptSecret, newWebhookSecret, rotate } from "./service";
import { generateWebhookSecretSchema, type WebhookKind } from "./types";

/** What the audit log keeps of a secret row: when and until when, never a secret. */
type AuditedSecret = {
  id: string;
  kind: WebhookKind;
  rotatedAt: Date;
  previousValidUntil: Date | null;
};

function auditable(s: AuditedSecret): Omit<AuditedSecret, "id"> {
  return { kind: s.kind, rotatedAt: s.rotatedAt, previousValidUntil: s.previousValidUntil };
}

/**
 * Makes (or rotates) the organisation's own secret for one webhook (ADMIN only). Returns the
 * secret in clear: the only time it is ever shown. From then on that webhook verifies this
 * organisation's calls with it, plus the replaced one during the overlap when `keepPrevious`;
 * the environment-wide secret stops verifying them. Audited without the secret.
 */
export async function generateWebhookSecret(
  actor: SessionUser,
  raw: unknown,
  deps: WebhookSecretDeps = {},
): Promise<{ secret: string; kind: WebhookKind; previousValidUntil: Date | null }> {
  assertCan(actor, "admin.manage");
  const input = parseInput(generateWebhookSecretSchema, raw);
  const config = deps.config ?? webhookSecretConfig();
  if (!config.key) {
    throw new AppError(
      "VALIDATION",
      "Webhook secrets can't be stored on this server yet. Ask the platform team to set WEBHOOK_ENCRYPTION_KEY.",
    );
  }
  const key = config.key;
  const organisationId = actor.organisationId;
  const db = tenantDb(organisationId);
  const now = deps.now ?? new Date();
  const secret = newWebhookSecret();
  const box = encryptSecret(secret, key, { organisationId, kind: input.kind });
  const where = { organisationId_kind: { organisationId, kind: input.kind } };
  const select = { id: true, kind: true, rotatedAt: true, previousValidUntil: true } as const;

  const before = await db.webhookSecret.findUnique({
    where,
    select: { ...select, secret: true, previousSecret: true },
  });
  const next = rotate(before, box, { keepPrevious: input.keepPrevious, now });
  const saved = await withAudit<AuditedSecret>(
    {
      actor,
      entity: "WebhookSecret",
      entityId: (s) => s.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ? auditable(before) : undefined,
      after: auditable,
    },
    () =>
      before
        ? db.webhookSecret.update({ where, data: next, select })
        : db.webhookSecret.create({ data: { kind: input.kind, ...next }, select }),
  );
  return { secret, kind: saved.kind, previousValidUntil: saved.previousValidUntil };
}
