import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { createApiKey } from "@/modules/cims/mutations";
import { listApiKeys } from "@/modules/cims/queries";

export const dynamic = "force-dynamic";

function fail(err: unknown) {
  const { status, body } = errorResponse(err);
  return NextResponse.json(body, { status });
}

/** GET /api/v1/admin/api-keys: every key (never the key itself or its hash). ADMIN only. */
export async function GET(req: Request) {
  try {
    return NextResponse.json({ data: await listApiKeys(await requireApiUser(req)) });
  } catch (err) {
    return fail(err);
  }
}

/**
 * POST /api/v1/admin/api-keys `{name, userId?}`: makes a key and returns it once in
 * `data.key`. ADMIN only.
 */
export async function POST(req: Request) {
  try {
    const user = await requireApiUser(req);
    const body: unknown = await req.json().catch(() => ({}));
    const { key, apiKey } = await createApiKey(user, body);
    return NextResponse.json({ data: { ...apiKey, key } }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
