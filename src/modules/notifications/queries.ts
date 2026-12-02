// notifications module - reads. A user only ever sees their own.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { FEED_LIMIT, type NotificationFeed, type NotificationView } from "./types";

export async function listNotifications(
  user: SessionUser,
  limit = FEED_LIMIT,
): Promise<NotificationView[]> {
  const db = tenantDb(user.organisationId);
  const rows = await db.notification.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(1, limit), 50),
    select: {
      id: true,
      kind: true,
      title: true,
      body: true,
      href: true,
      readAt: true,
      createdAt: true,
    },
  });
  return rows.map(({ readAt, createdAt, ...r }) => ({
    ...r,
    read: !!readAt,
    createdAt: createdAt.toISOString(),
  }));
}

export async function countUnread(user: SessionUser): Promise<number> {
  const db = tenantDb(user.organisationId);
  return db.notification.count({ where: { userId: user.id, readAt: null } });
}

export async function getNotificationFeed(user: SessionUser): Promise<NotificationFeed> {
  const [items, unread] = await Promise.all([listNotifications(user), countUnread(user)]);
  return { items, unread };
}
