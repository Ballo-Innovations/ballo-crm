import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { syncOffline } from "@/modules/offline/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/offline/sync: sends what a person did with no signal (E21-19). Each item is
 * answered SYNCED, CONFLICT or REJECTED; an item with no answer is kept and sent again.
 */
export async function POST(req: Request) {
  try {
    const user = await requireApiUser(req);
    const body: unknown = await req.json().catch(() => null);
    return NextResponse.json({ data: await syncOffline(user, body) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
