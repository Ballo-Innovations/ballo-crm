// notifications module - writes. Producers in other modules call `createNotifications`; the bell
// marks rows read through `markNotificationRead` / `markAllNotificationsRead`.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { shouldNotify } from "./service";
import { notificationIdSchema, type NotificationDraft } from "./types";

const MAX_TEXT = 300;
const clip = (s: string) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT - 1) + "…" : s);

/**
 * Stores notifications in one organisation (ADR-005), skipping any for the actor themselves or for nobody. Never throws: a
 * notification is a side effect, and the change that caused it has already happened.
 * Returns how many were written.
 */
export async function createNotifications(
  organisationId: string,
  drafts: (NotificationDraft | null | undefined)[],
  actorId: string | null | undefined,
): Promise<number> {
  const data = drafts.flatMap((d) =>
    d && shouldNotify(d.userId, actorId)
      ? [
          {
            userId: d.userId,
            kind: d.kind,
            title: clip(d.title),
            body: clip(d.body),
            href: d.href ?? null,
          },
        ]
      : [],
  );
  if (!data.length) return 0;
  try {
    return (await tenantDb(organisationId).notification.createMany({ data })).count;
  } catch {
    return 0;
  }
}

export function createNotification(
  organisationId: string,
  draft: NotificationDraft | null | undefined,
  actorId: string | null | undefined,
): Promise<number> {
  return createNotifications(organisationId, [draft], actorId);
}

/** Marks one of the user's own notifications read. Someone else's reads as not found. */
export async function markNotificationRead(user: SessionUser, raw: unknown) {
  const db = tenantDb(user.organisationId);
  const id = parseInput(notificationIdSchema, raw);
  const before = await db.notification.findFirst({
    where: { id, userId: user.id },
    select: { id: true, readAt: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That notification isn't available.");
  if (before.readAt) return before;
  return withAudit(
    {
      actor: user,
      entity: "Notification",
      entityId: id,
      action: "UPDATE",
      before,
      after: (n: { id: string; readAt: Date | null }) => n,
    },
    () =>
      db.notification.update({
        where: { id },
        data: { readAt: new Date() },
        select: { id: true, readAt: true },
      }),
  );
}

/** Marks every unread notification of the user read; returns how many changed. */
export async function markAllNotificationsRead(user: SessionUser): Promise<number> {
  const db = tenantDb(user.organisationId);
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } });
  if (!unread) return 0;
  return withAudit(
    {
      actor: user,
      entity: "Notification",
      entityId: user.id,
      action: "UPDATE",
      before: { unread },
      after: () => ({ unread: 0 }),
    },
    async () =>
      (
        await db.notification.updateMany({
          where: { userId: user.id, readAt: null },
          data: { readAt: new Date() },
        })
      ).count,
  );
}
