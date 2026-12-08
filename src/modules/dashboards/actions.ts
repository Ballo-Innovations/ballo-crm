"use server";

// dashboards module - server actions. Every mutating action: role check, zod parse, withAudit.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import type { DashboardKey } from "./kpis";
import { saveDashboardKpis } from "./kpi-settings";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** E21-03: saves the executive dashboard's figures, in order. ADMIN. */
export async function saveDashboardKpisAction(raw: unknown): Promise<ActionResult<DashboardKey[]>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await saveDashboardKpis(user, raw);
    revalidatePath("/dashboard");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
