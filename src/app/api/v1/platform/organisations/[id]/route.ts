import { NextResponse } from "next/server";

import { getSessionIdentity } from "@/lib/auth";
import { errorResponse } from "@/lib/validation";
import { runConsoleCommand } from "@/modules/platform/mutations";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/v1/platform/organisations/{id} (E12-14): one console command on one organisation.
 * Body: `{ action: "suspend" | "reactivate" | "activate" | "endTrial" }`,
 * `{ action: "extendTrial", days }` or `{ action: "changePlan", plan }`. Platform admins only,
 * by session; 404 for anyone else. 409 when the command does not apply to the organisation's
 * state. Audited in the affected organisation's log with the platform admin as actor.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getSessionIdentity();
    const body: unknown = await req.json().catch(() => ({}));
    const data = await runConsoleCommand(actor, (await params).id, body);
    return NextResponse.json({ data });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
