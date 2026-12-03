import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { assertCan } from "@/lib/rbac";
import { errorResponse } from "@/lib/validation";
import { listAccounts } from "@/modules/accounts/queries";
import { parseListParams } from "@/modules/accounts/service";
import { sectorKeys } from "@/modules/sectors/queries";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/accounts?q&sector&tier&lifecycle&sort&dir&page&pageSize: accounts the caller may
 * see (a rep: their team's), by session or API key. REP and up.
 */
export async function GET(req: Request) {
  try {
    const user = assertCan(await requireApiUser(req), "records.view");
    const raw = Object.fromEntries(new URL(req.url).searchParams);
    const { rows, total, page, pageCount } = await listAccounts(
      user,
      parseListParams(raw, await sectorKeys(user)),
    );
    return NextResponse.json({ data: rows, meta: { total, page, pageCount } });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
