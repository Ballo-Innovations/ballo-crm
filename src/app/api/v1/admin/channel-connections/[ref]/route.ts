import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { disconnectChannel } from "@/modules/leadgen/channels/store";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/v1/admin/channel-connections/{id} (E13-05): disconnects one of the organisation's
 * channel accounts. The grant is revoked with the provider where its API allows, the token is
 * deleted, the webhook subscription removed and the sources no other account serves are
 * stopped. ADMIN only, audited; another organisation's id is 404.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  try {
    const user = await requireApiUser(req);
    const { ref } = await params;
    return NextResponse.json({ data: await disconnectChannel(user, { id: ref }) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
