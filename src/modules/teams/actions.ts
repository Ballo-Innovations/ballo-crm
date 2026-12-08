"use server";

// teams module - server actions (E18-02): the session user -> the checked, validated, audited
// write in mutations.ts. Every screen is refreshed, since a team change moves what managers see.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { deleteTeam, deleteTerritory, saveTeam, saveTerritory, setMemberTeam } from "./mutations";

export type ActionResult<T = unknown> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(write: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await write(user);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function saveTeamAction(input: unknown) {
  return run(async (u) => ({ id: (await saveTeam(u, input)).id }));
}
export async function deleteTeamAction(input: unknown) {
  return run((u) => deleteTeam(u, input));
}
export async function setMemberTeamAction(input: unknown) {
  return run((u) => setMemberTeam(u, input));
}
export async function saveTerritoryAction(input: unknown) {
  return run((u) => saveTerritory(u, input));
}
export async function deleteTerritoryAction(input: unknown) {
  return run((u) => deleteTerritory(u, input));
}
