// The copy the installed app keeps on the device (E21-19): one small IndexedDB store. Nothing
// here talks to the server; see sync.ts.

import type { QueueEntry } from "@/modules/offline/service";
import type { OfflineSnapshot } from "@/modules/offline/types";

const DB_NAME = "ballocrm-offline";
const STORE = "kv";

type Kept = { snapshot: OfflineSnapshot; queue: QueueEntry[]; recent: string };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The device store did not open."));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("The device store failed."));
    });
  } finally {
    db.close();
  }
}

/** Null when nothing is kept, or the browser has no store (private windows on some phones). */
export async function read<K extends keyof Kept>(key: K): Promise<Kept[K] | null> {
  try {
    return ((await run("readonly", (s) => s.get(key))) as Kept[K] | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function write<K extends keyof Kept>(key: K, value: Kept[K]): Promise<boolean> {
  try {
    await run("readwrite", (s) => s.put(value, key));
    return true;
  } catch {
    return false;
  }
}

/** Forgets everything kept on this device: on sign-out, and when someone else signs in. */
export async function forgetAll(): Promise<void> {
  try {
    await run("readwrite", (s) => s.clear());
  } catch {
    // Nothing was kept.
  }
}
