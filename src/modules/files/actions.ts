"use server";

// files module - Files on leads, deals and accounts (E15-06).
//
// Server actions: the session user -> the checked, audited write in mutations.ts. Uploads go
// through POST /files/upload (a server action body is capped well below a file's size).

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { deleteFile, renameFile } from "./mutations";
import { listFiles } from "./queries";
import type { FileTarget } from "./service";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function listFilesAction(target: FileTarget) {
  return run((user) => listFiles(user, target));
}

export async function renameFileAction(id: string, name: string) {
  return run((user) => renameFile(user, id, { name }));
}

export async function deleteFileAction(id: string) {
  return run((user) => deleteFile(user, id));
}
