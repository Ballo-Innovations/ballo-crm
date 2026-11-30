import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { createUser } from "@/modules/cims/mutations";
import { listUsers } from "@/modules/cims/queries";

export const dynamic = "force-dynamic";

async function signedIn() {
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  return user;
}

function fail(err: unknown) {
  const { status, body } = errorResponse(err);
  return NextResponse.json(body, { status });
}

/** GET /api/v1/admin/users: every user with role and status. ADMIN only (TC-02). */
export async function GET() {
  try {
    return NextResponse.json({ data: await listUsers(await signedIn()) });
  } catch (err) {
    return fail(err);
  }
}

/** POST /api/v1/admin/users: add a user `{name, email, role, teamId?, password}`. ADMIN only. */
export async function POST(req: Request) {
  try {
    const user = await signedIn();
    const body: unknown = await req.json().catch(() => ({}));
    return NextResponse.json({ data: await createUser(user, body) }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
