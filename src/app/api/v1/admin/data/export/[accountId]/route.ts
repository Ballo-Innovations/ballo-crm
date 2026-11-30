import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { exportAccount } from "@/modules/cims/mutations";

export const dynamic = "force-dynamic";

/** POST /api/v1/admin/data/export/{accountId}: the account's data as JSON (TC-71). ADMIN only. */
export async function POST(req: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const user = await requireApiUser(req);
    return NextResponse.json({ data: await exportAccount(user, (await params).accountId) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
