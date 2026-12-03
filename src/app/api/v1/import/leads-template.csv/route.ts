import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { leadTemplateCsv } from "@/modules/csv/service";
import { getSectors } from "@/modules/sectors/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/import/leads-template.csv: the columns a lead import reads, with an example row. */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    return new NextResponse(`﻿${leadTemplateCsv(await getSectors(user))}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="ballocrm-leads-template.csv"',
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
