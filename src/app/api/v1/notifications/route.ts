import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { getNotificationFeed } from "@/modules/notifications/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/notifications: the caller's latest notifications and unread count (the bell). */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    return NextResponse.json({ data: await getNotificationFeed(user) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
