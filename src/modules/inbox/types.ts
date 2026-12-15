// inbox module - forms and views (E14-09, E21-11).

import { z } from "zod";

import {
  INBOX_STATUSES,
  INBOX_VIEWS,
  MAX_RESPONSE_MINUTES,
  MIN_RESPONSE_MINUTES,
  type InboxStatus,
  type InboxView,
  type RepResponse,
} from "./service";

const contactId = z.string({ error: "Choose a conversation." }).trim().min(1).max(40);

export const claimSchema = z.object({ contactId });

export const assignSchema = z.object({
  contactId,
  /** Null takes it back to Unassigned. */
  assigneeId: z.string().trim().min(1).max(40).nullable(),
});

export const closeSchema = z.object({ contactId, closed: z.boolean() });

export const presenceSchema = z.object({ contactId, typing: z.boolean() });

export const responseTimeSchema = z.object({
  minutes: z.coerce
    .number({ error: "Enter a number of minutes." })
    .int("Enter whole minutes.")
    .min(MIN_RESPONSE_MINUTES, `Enter at least ${MIN_RESPONSE_MINUTES} minutes.`)
    .max(MAX_RESPONSE_MINUTES, "Enter 7 days or less."),
});

export const inboxViewSchema = z.enum(INBOX_VIEWS).catch("all");
export const inboxStatusSchema = z.enum(["any", ...INBOX_STATUSES]).catch("any");
export type StatusFilter = "any" | InboxStatus;

export type Person = { id: string; name: string };

/** What the inbox knows about one conversation, beside its messages. */
export type ThreadState = {
  contactId: string;
  assignee: Person | null;
  status: InboxStatus;
  /** When the customer's unanswered message arrived; null when it is their turn. */
  waitingSince: Date | null;
  overdue: boolean;
};

export type InboxCounts = Record<InboxView, number>;

/** The open conversation's inbox bar. */
export type ThreadInbox = ThreadState & {
  responseMinutes: number;
  /** May take it for themselves. */
  canClaim: boolean;
  /** May give it to someone else (managers and admins); `people` is who to. */
  canAssign: boolean;
  canRelease: boolean;
  canClose: boolean;
  people: Person[];
  /** Someone else is writing a reply right now. */
  replying: Person | null;
};

export type ResponseTimes = {
  fromDay: string;
  toDay: string;
  responseMinutes: number;
  rows: (RepResponse & { name: string })[];
  /** May change the organisation's response time. */
  canEditTarget: boolean;
};

export type { InboxStatus, InboxView };
