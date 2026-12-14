"use server";

// recordtypes module - server actions (E22): the session user -> the checked, audited write.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  createRecord,
  createRecordType,
  deleteRecord,
  deleteRecordType,
  moveRecordType,
  setRecordTypeArchived,
  updateRecord,
  updateRecordType,
} from "./mutations";
import { getRecord, listLinkedRecords, searchLinkTargets } from "./queries";
import { LINK_KEYS, type LinkKey } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  opts: { menu?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    // The types are part of the menu, which the app layout builds.
    if (opts.menu) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

function link(raw: string): LinkKey {
  const found = LINK_KEYS.find((k) => k === raw);
  if (!found) throw new AppError("VALIDATION", "That link isn't known.");
  return found;
}

export async function createRecordTypeAction(input: unknown) {
  return run(async (u) => (await createRecordType(u, input)).key, { menu: true });
}

export async function updateRecordTypeAction(id: string, input: unknown) {
  return run(async (u) => (await updateRecordType(u, id, input)).key, { menu: true });
}

export async function archiveRecordTypeAction(id: string, archived: boolean) {
  return run((u) => setRecordTypeArchived(u, id, archived === true), { menu: true });
}

export async function moveRecordTypeAction(id: string, dir: "up" | "down") {
  return run((u) => moveRecordType(u, id, dir === "up" ? "up" : "down"), { menu: true });
}

export async function deleteRecordTypeAction(id: string) {
  return run((u) => deleteRecordType(u, id), { menu: true });
}

export async function createRecordAction(typeKey: string, input: Record<string, string>) {
  return run((u) => createRecord(u, typeKey, input));
}

export async function updateRecordAction(id: string, input: Record<string, string>) {
  return run((u) => updateRecord(u, id, input));
}

export async function deleteRecordAction(id: string) {
  return run((u) => deleteRecord(u, id));
}

export async function getRecordAction(id: string) {
  return run(async (u) => {
    const found = await getRecord(u, id);
    if (!found) throw new AppError("NOT_FOUND", "That record isn't available.");
    return found;
  });
}

export async function listLinkedRecordsAction(to: string, id: string) {
  return run((u) => listLinkedRecords(u, link(to), id));
}

export async function searchLinkTargetsAction(to: string, q: string) {
  return run((u) => searchLinkTargets(u, link(to), q));
}
