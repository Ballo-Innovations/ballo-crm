import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { searchRecords } from "@/modules/search/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/search?q=: ⌘K results the caller may see, grouped by record type. */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    const q = new URL(req.url).searchParams.get("q") ?? "";
    return NextResponse.json({ data: await searchRecords(user, q) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
