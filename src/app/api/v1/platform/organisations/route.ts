import { NextResponse } from "next/server";

import { getSessionIdentity } from "@/lib/auth";
import { errorResponse } from "@/lib/validation";
import { listOrganisations } from "@/modules/platform/queries";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/platform/organisations (E12-14): every organisation with its plan, status, trial
 * end, active members and created date. Platform admins only, by session; an API key belongs to
 * one organisation and is never enough. Anyone else who is signed in gets 404, as if the route
 * did not exist.
 */
export async function GET() {
  try {
    return NextResponse.json({ data: await listOrganisations(await getSessionIdentity()) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
