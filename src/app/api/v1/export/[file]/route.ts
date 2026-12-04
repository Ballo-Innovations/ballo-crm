import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { exportCsv } from "@/modules/csv/queries";
import { EXPORT_ENTITIES, type ExportEntity } from "@/modules/csv/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/export/{leads|accounts|opportunities}.csv?<list filters>: the list as CSV, with
 * the same visibility and filters as the screen (the query is the list's URL query). Money is
 * in the organisation's currency, with its decimals (E12-16); dates are ISO 8601 UTC. By session or API key; audited.
 */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  try {
    const { file } = await params;
    const entity = file.replace(/\.csv$/, "") as ExportEntity;
    if (!file.endsWith(".csv") || !EXPORT_ENTITIES.includes(entity)) {
      throw new AppError("NOT_FOUND", "Export leads.csv, accounts.csv or opportunities.csv.");
    }
    const user = await requireApiUser(req);
    const raw = Object.fromEntries(new URL(req.url).searchParams);
    const { csv } = await exportCsv(user, entity, raw);
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(`﻿${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ballocrm-${entity}-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
