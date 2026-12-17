"use server";

// materials module - Proof material library (E15-09).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.
// Uploads go through POST /materials/upload (a server action body is too small for a file).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  materialLinkForContact,
  sendMaterial,
  setMaterialRetired,
  updateMaterial,
} from "./mutations";
import { getDealMaterials, materialOptions } from "./queries";
import type { MaterialMeta, SendMaterialInput } from "./types";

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

export async function updateMaterialAction(id: string, meta: MaterialMeta) {
  return run(async (user) => {
    const saved = await updateMaterial(user, id, meta);
    revalidatePath("/pipeline/kit");
    return saved;
  });
}

export async function setMaterialRetiredAction(id: string, retired: boolean) {
  return run(async (user) => {
    const saved = await setMaterialRetired(user, id, retired);
    revalidatePath("/pipeline/kit");
    return saved;
  });
}

export async function getDealMaterialsAction(opportunityId: string) {
  return run((user) => getDealMaterials(user, opportunityId));
}

export async function sendMaterialAction(
  assetId: string,
  opportunityId: string,
  input: SendMaterialInput,
) {
  return run((user) => sendMaterial(user, assetId, opportunityId, input));
}

export async function materialOptionsAction() {
  return run((user) => materialOptions(user));
}

export async function materialLinkForContactAction(assetId: string, contactId: string) {
  return run((user) => materialLinkForContact(user, assetId, contactId));
}
