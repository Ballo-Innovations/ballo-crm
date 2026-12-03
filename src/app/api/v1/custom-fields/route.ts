import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { listActiveDefs } from "@/modules/customfields/queries";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/custom-fields: the organisation's active custom fields (E18-03), so an API caller
 * knows the keys, types and choices that `customFields` on leads, accounts, contacts and deals
 * takes. REP and up.
 */
export async function GET(req: Request) {
  try {
    const defs = await listActiveDefs(await requireApiUser(req));
    return NextResponse.json({
      data: defs.map(({ entity, key, label, type, options, required }) => ({
        entity,
        key,
        label,
        type,
        options,
        required,
      })),
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
