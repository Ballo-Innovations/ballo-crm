import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { changeUser } from "@/modules/cims/mutations";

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

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/v1/admin/users/{id}: `{role?, active?}`. ADMIN only. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const user = await signedIn();
    const body: unknown = await req.json().catch(() => ({}));
    return NextResponse.json({ data: await changeUser(user, (await params).id, body) });
  } catch (err) {
    return fail(err);
  }
}

/** DELETE /api/v1/admin/users/{id}: deactivates the user (kept for the audit trail). ADMIN only. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const user = await signedIn();
    return NextResponse.json({
      data: await changeUser(user, (await params).id, { active: false }),
    });
  } catch (err) {
    return fail(err);
  }
}
