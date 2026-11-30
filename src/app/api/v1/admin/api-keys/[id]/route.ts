import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { revokeApiKey } from "@/modules/cims/mutations";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/admin/api-keys/{id}: revokes the key. ADMIN only. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await revokeApiKey(await requireApiUser(req), (await params).id);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
