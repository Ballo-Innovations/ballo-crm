import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { returnDueNurtureLeads } from "@/modules/pipeline/mutations";
import { sweepDueTasks } from "@/modules/tasks/mutations";
import { countOverdueTasks } from "@/modules/tasks/queries";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/tasks/summary: how many of the caller's tasks are overdue (the Tasks button in
 * the top bar polls this). It also sends the caller's "due now" reminders, so one arrives
 * within a minute of a task's time while they are in the app (E14-02), and brings back the
 * organisation's nurtured leads whose revisit date has come (E14-08).
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    // Nurtured leads whose date has come return first, so their task is counted below.
    await returnDueNurtureLeads(user.organisationId).catch(() => 0);
    await sweepDueTasks(user.organisationId, user.id);
    return NextResponse.json({ data: { overdue: await countOverdueTasks(user) } });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
