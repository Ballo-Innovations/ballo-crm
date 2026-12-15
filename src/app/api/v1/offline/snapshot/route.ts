import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { getOfflineSnapshot } from "@/modules/offline/queries";
import { parseRecent } from "@/modules/offline/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/offline/snapshot?recent=account:<id>,lead:<id>: what the installed app keeps for
 * when there is no signal (E21-19): the caller's tasks for today, the briefing, the records
 * named in `recent` that they may see, and the next events' lists. Never cached by a proxy.
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    const recent = parseRecent(new URL(req.url).searchParams.get("recent"));
    return NextResponse.json(
      { data: await getOfflineSnapshot(user, recent) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
