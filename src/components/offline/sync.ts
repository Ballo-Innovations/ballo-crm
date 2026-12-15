// Keeping the device's copy fresh and sending its queue (E21-19). Used by the app (while
// signed in) and by the offline screen (when the signal comes back).

import {
  applyResults,
  parseRecent,
  pendingItems,
  type QueueEntry,
} from "@/modules/offline/service";
import type { OfflineSnapshot, SyncResult } from "@/modules/offline/types";

import { read, write } from "./store";

/** Told to every open part of the app when the kept copy or the queue changed. */
export const OFFLINE_CHANGED = "ballocrm:offline-changed";
const changed = () => window.dispatchEvent(new Event(OFFLINE_CHANGED));

export function newClientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Takes a fresh copy from the server. When the person signed in is not the one the device's
 * copy belongs to, their queue goes: it can only ever be sent as the person who made it.
 */
export async function refreshSnapshot(): Promise<OfflineSnapshot | null> {
  const recent = parseRecent(await read("recent"));
  const query = recent.map((r) => `${r.type}:${r.id}`).join(",");
  const response = await fetch(`/api/v1/offline/snapshot?recent=${encodeURIComponent(query)}`, {
    cache: "no-store",
  });
  if (!response.ok) return null;
  const { data } = (await response.json()) as { data: OfflineSnapshot };
  const before = await read("snapshot");
  const same =
    before?.identity.userId === data.identity.userId &&
    before.identity.organisationId === data.identity.organisationId;
  if (before && !same) await write("queue", []);
  await write("snapshot", data);
  changed();
  return data;
}

export async function addToQueue(entry: QueueEntry): Promise<boolean> {
  const queue = (await read("queue")) ?? [];
  const kept = await write("queue", [...queue, entry]);
  changed();
  return kept;
}

export async function replaceQueue(queue: QueueEntry[]): Promise<void> {
  await write("queue", queue);
  changed();
}

export type SendOutcome =
  | { kind: "nothing" }
  | { kind: "sent"; results: SyncResult[] }
  | { kind: "signed-out" }
  | { kind: "refused"; message: string }
  | { kind: "unreachable" };

/** Sends what is waiting. Whatever the server did not answer stays for the next try. */
export async function sendQueue(): Promise<SendOutcome> {
  const [queue, snapshot] = await Promise.all([read("queue"), read("snapshot")]);
  const items = pendingItems(queue ?? []);
  if (!items.length || !snapshot) return { kind: "nothing" };
  let response: Response;
  try {
    response = await fetch("/api/v1/offline/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identity: {
          userId: snapshot.identity.userId,
          organisationId: snapshot.identity.organisationId,
        },
        items: items.slice(0, 50),
      }),
    });
  } catch {
    return { kind: "unreachable" };
  }
  if (response.status === 401) return { kind: "signed-out" };
  const body = (await response.json().catch(() => null)) as {
    data?: { results: SyncResult[] };
    error?: { message: string };
  } | null;
  if (!response.ok || !body?.data) {
    if (response.status >= 500) return { kind: "unreachable" };
    return { kind: "refused", message: body?.error?.message ?? "The server refused these." };
  }
  // Read again: something may have been added while the request was out.
  const latest = (await read("queue")) ?? [];
  await replaceQueue(applyResults(latest, body.data.results));
  return { kind: "sent", results: body.data.results };
}
