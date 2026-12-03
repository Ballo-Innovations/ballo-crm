import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { reportCsvFor } from "@/modules/reports/queries";
import { parseDefinition } from "@/modules/reports/service";

export const dynamic = "force-dynamic";

/**
 * GET /reports/export?d=<definition JSON> (E17-07): the report as CSV, every matching row (or
 * its groups), with the viewer's visibility. Money is in ngwee as stored; dates ISO 8601 UTC.
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    let raw: unknown = null;
    try {
      raw = JSON.parse(new URL(req.url).searchParams.get("d") ?? "null");
    } catch {
      raw = null;
    }
    const def = parseDefinition(raw);
    const csv = await reportCsvFor(user, def);
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(`﻿${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ballocrm-report-${def.source}-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
