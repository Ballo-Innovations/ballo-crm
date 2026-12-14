// privacy module - data protection requests (E21-22). Pure: no DB access, no I/O.
// A person asks for their data or to be erased; the request is logged and must be answered
// within the period the Data Protection Act gives.

import type { DataRequestKind, DataRequestStatus } from "@prisma/client";

const DAY = 86_400_000;

/** Days from the day a request is received to the day it must be answered by. */
export const REQUEST_DAYS = 30;
/** A request this close to its due date is flagged. */
export const DUE_SOON_DAYS = 7;
export const SUBJECT_MAX = 120;
export const OUTCOME_MAX = 300;
/** What the log says in place of who asked, once their data has been erased. */
export const ERASED_SUBJECT = "Erased person";

export const REQUEST_KIND_LABEL: Record<DataRequestKind, string> = {
  EXPORT: "Copy of their data",
  ERASE: "Erase their data",
};

export const REQUEST_STATUS_LABEL: Record<DataRequestStatus, string> = {
  OPEN: "Open",
  DONE: "Done",
  REFUSED: "Refused",
};

/** The day a request received on `receivedAt` must be answered by. */
export function requestDueAt(receivedAt: Date): Date {
  return new Date(receivedAt.getTime() + REQUEST_DAYS * DAY);
}

export type RequestState = "done" | "refused" | "overdue" | "dueSoon" | "open";

/** Where a request stands today. The due date itself still counts as in time. */
export function requestState(
  request: { status: DataRequestStatus; dueAt: Date },
  now: Date,
): RequestState {
  if (request.status === "DONE") return "done";
  if (request.status === "REFUSED") return "refused";
  const left = daysLeft(request.dueAt, now);
  if (left < 0) return "overdue";
  return left <= DUE_SOON_DAYS ? "dueSoon" : "open";
}

/** Whole days until the end of the due date (UTC); negative once it has passed. */
export function daysLeft(dueAt: Date, now: Date): number {
  const end = Date.UTC(dueAt.getUTCFullYear(), dueAt.getUTCMonth(), dueAt.getUTCDate()) + DAY;
  return Math.ceil((end - now.getTime()) / DAY) - 1;
}

/** "Due in 12 days", "Due today", "3 days overdue". */
export function dueLabel(dueAt: Date, now: Date): string {
  const left = daysLeft(dueAt, now);
  if (left === 0) return "Due today";
  if (left > 0) return `Due in ${left} ${left === 1 ? "day" : "days"}`;
  return `${-left} ${left === -1 ? "day" : "days"} overdue`;
}

/** Open requests first, the most urgent on top; then the closed ones, newest first. */
export function sortRequests<
  T extends { status: DataRequestStatus; dueAt: Date; completedAt: Date | null },
>(rows: readonly T[]): T[] {
  const open = rows
    .filter((r) => r.status === "OPEN")
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  const closed = rows
    .filter((r) => r.status !== "OPEN")
    .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
  return [...open, ...closed];
}
