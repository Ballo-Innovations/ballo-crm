// leadgen module - intake link writes (E13-19, E13-20): a manager creates a referral, event or
// webinar link and turns it off or on. Order per AGENTS.md: role check -> zod parse -> withAudit;
// every read and write goes through the organisation's tenant client (ADR-005). The token is
// returned once, here, and only its hash is stored.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { listLeadOwnerOptions } from "@/modules/pipeline/queries";

import {
  createLinkSchema,
  expiryFromDay,
  hashLinkToken,
  linkPath,
  newLinkToken,
  setLinkActiveSchema,
} from "./service";

/** Who manages intake links: managers and admins. */
export const LINK_MANAGERS = ["ADMIN", "MANAGER"] as const;

/** What the audit log keeps of a link: never the token, and not even its hash. */
const LINK_AUDIT_FIELDS = {
  id: true,
  kind: true,
  label: true,
  ownerId: true,
  active: true,
  expiresAt: true,
} as const;

export type CreatedLink = { id: string; token: string; path: string };

/** A new link; the token comes back once and cannot be shown again. */
export async function createIntakeLink(
  user: SessionUser,
  raw: unknown,
  deps: { token?: () => string } = {},
): Promise<CreatedLink> {
  assertRole(user, LINK_MANAGERS);
  const input = parseInput(createLinkSchema, raw);
  const db = tenantDb(user.organisationId);
  if (input.ownerId) {
    const owners = await listLeadOwnerOptions(user);
    if (!owners.some((o) => o.id === input.ownerId)) {
      throw new AppError("VALIDATION", "Check the highlighted fields.", {
        ownerId: "Pick someone in your organisation.",
      });
    }
  }
  const token = (deps.token ?? newLinkToken)();
  const link = await withAudit(
    {
      actor: user,
      entity: "IntakeLink",
      entityId: (l: { id: string }) => l.id,
      action: "CREATE",
      after: (l: unknown) => l,
    },
    () =>
      db.intakeLink.create({
        data: {
          kind: input.kind,
          label: input.label,
          ownerId: input.ownerId ?? null,
          expiresAt: expiryFromDay(input.expiresOn),
          tokenHash: hashLinkToken(token),
        },
        select: LINK_AUDIT_FIELDS,
      }),
  );
  return { id: link.id, token, path: linkPath(token) };
}

/** Turns a link off (it then shows a plain message and takes nothing) or back on. */
export async function setIntakeLinkActive(user: SessionUser, raw: unknown): Promise<void> {
  assertRole(user, LINK_MANAGERS);
  const input = parseInput(setLinkActiveSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.intakeLink.findFirst({
    where: { id: input.id },
    select: LINK_AUDIT_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "There is no such link.");
  await withAudit(
    {
      actor: user,
      entity: "IntakeLink",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (l: unknown) => l,
    },
    () =>
      db.intakeLink.update({
        where: { id: before.id },
        data: { active: input.active },
        select: LINK_AUDIT_FIELDS,
      }),
  );
}
