import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { createUser } from "@/modules/cims/mutations";
import { listUsers } from "@/modules/cims/queries";

export const dynamic = "force-dynamic";

function fail(err: unknown) {
  const { status, body } = errorResponse(err);
  return NextResponse.json(body, { status });
}

/** GET /api/v1/admin/users: every user with role and status. ADMIN only (TC-02). */
export async function GET(req: Request) {
  try {
    return NextResponse.json({ data: await listUsers(await requireApiUser(req)) });
  } catch (err) {
    return fail(err);
  }
}

/** POST /api/v1/admin/users: add a user `{name, email, role, teamId?, password}`. ADMIN only. */
export async function POST(req: Request) {
  try {
    const user = await requireApiUser(req);
    const body: unknown = await req.json().catch(() => ({}));
    return NextResponse.json({ data: await createUser(user, body) }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
