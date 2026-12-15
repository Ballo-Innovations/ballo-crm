import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { readRecording } from "@/modules/conversations/queries";

export const dynamic = "force-dynamic";

/**
 * GET /recordings/{eventId}: the recording of a call or meeting (E16-05), for playback. Only
 * for someone who can open the account it is on; there is no public link, and nothing is
 * cached outside the browser tab.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const recording = await readRecording(user, (await params).id);
    return new NextResponse(Buffer.from(recording.body), {
      headers: {
        "Content-Type": recording.mime,
        "Content-Disposition": "inline",
        "Content-Length": String(recording.body.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
