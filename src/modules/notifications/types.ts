import type { NotificationKind } from "@prisma/client";
import { z } from "zod";

/** One row in the bell panel. Dates go over the wire as ISO strings. */
export type NotificationView = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string | null;
  read: boolean;
  createdAt: string;
};

export type NotificationFeed = { items: NotificationView[]; unread: number };

/** What a producer hands to `createNotification`. */
export type NotificationDraft = {
  /** Who receives it; null or undefined means nobody (an unowned record). */
  userId: string | null | undefined;
  kind: NotificationKind;
  title: string;
  body: string;
  href?: string | null;
};

/** How many the panel shows. */
export const FEED_LIMIT = 20;

export const notificationIdSchema = z
  .string({ error: "That notification isn't available." })
  .trim()
  .min(1, "That notification isn't available.")
  .max(40, "That notification isn't available.");
