// mailsync module - forms and views (E17-05).

import type { MailboxProvider, MailboxStatus, SyncedItemKind } from "@prisma/client";
import { z } from "zod";

export const MAILBOX_PROVIDERS = ["google", "microsoft"] as const;
export type MailboxProviderKey = (typeof MAILBOX_PROVIDERS)[number];
export const isMailboxProvider = (v: unknown): v is MailboxProviderKey =>
  MAILBOX_PROVIDERS.some((p) => p === v);

export const PROVIDER_LABEL: Record<MailboxProviderKey, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

export const mailboxOptionsSchema = z.object({
  connectionId: z.string().min(1),
  syncMail: z.boolean(),
  syncCalendar: z.boolean(),
  /** E14-10: send the user's email from this mailbox. Left out: unchanged. */
  sendAs: z.boolean().optional(),
});

export const disconnectSchema = z.object({
  connectionId: z.string().min(1),
  /** Also take off the timeline everything this mailbox's sync added. */
  remove: z.boolean(),
});

export const itemSchema = z.object({ itemId: z.string().min(1) });
export const fullBodySchema = z.object({ fullBody: z.boolean() });

export type MailboxRow = {
  id: string;
  provider: MailboxProvider;
  address: string;
  status: MailboxStatus;
  syncMail: boolean;
  syncCalendar: boolean;
  /** E14-10: the user's email from the CRM goes out from this mailbox. */
  sendAs: boolean;
  /** Sent from it through the CRM in the last hour and day, with the limits. */
  sent: { hour: number; day: number; hourLimit: number; dayLimit: number };
  lastSyncAt: Date | null;
  lastError: string | null;
  /** How many items on the timeline came from this mailbox. */
  added: number;
};

export type SyncedRow = {
  id: string;
  kind: SyncedItemKind;
  title: string;
  /** The account or the lead it is on. */
  on: string;
  href: string;
  at: Date;
};

export type MailboxView = {
  /** Which providers can be connected on this server. */
  available: Record<MailboxProviderKey, boolean>;
  connections: MailboxRow[];
  /** The latest items the user's own sync added. */
  recent: SyncedRow[];
  /** The organisation keeps the whole text of synced mail. */
  fullBody: boolean;
  /** The user may change that (admins). */
  canSetFullBody: boolean;
};

export type SyncResult = {
  /** Mail and meetings read from the mailbox. */
  read: number;
  added: number;
  /** Skipped by a rule (private, newsletter, no-reply, internal, cancelled, not yet). */
  skipped: number;
  /** Nobody on it is a contact or an open lead: left alone. */
  unmatched: number;
  /** Already on the timeline, from an earlier sync or a colleague's mailbox. */
  duplicates: number;
  error: string | null;
};
