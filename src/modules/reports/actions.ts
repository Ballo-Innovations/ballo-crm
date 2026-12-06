"use server";

// reports module - server actions (E17-07): the session user -> queries.ts / mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  addStarterReports,
  createReport,
  deleteReport,
  pinReport,
  shareReport,
  updateReport,
} from "./mutations";
import { runReport } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  revalidate = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (revalidate) {
      revalidatePath("/reports");
      revalidatePath("/dashboard");
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function runReportAction(definition: unknown, page = 1) {
  return run((u) => runReport(u, definition, page), false);
}

export async function createReportAction(input: unknown) {
  return run(async (u) => (await createReport(u, input)).id);
}

export async function updateReportAction(id: string, input: unknown) {
  return run(async (u) => (await updateReport(u, id, input)).id);
}

export async function shareReportAction(id: string, shared: boolean) {
  return run(async (u) => (await shareReport(u, id, shared)).shared);
}

export async function pinReportAction(id: string, pinned: boolean) {
  return run(async (u) => {
    await pinReport(u, id, pinned);
    return pinned;
  });
}

export async function deleteReportAction(id: string) {
  return run(async (u) => {
    await deleteReport(u, id);
    return null;
  });
}

export async function addStarterReportsAction() {
  return run((u) => addStarterReports(u));
}
