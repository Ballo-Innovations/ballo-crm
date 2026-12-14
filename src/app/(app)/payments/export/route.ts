import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { listPaymentsForExport, parsePaymentsParams } from "@/modules/payments/queries";
import { paymentsCsv } from "@/modules/payments/service";

export const dynamic = "force-dynamic";

/**
 * GET /payments/export?q=&account= (E21-15): the payments the list shows, as CSV. With
 * `account`, that account's statement.
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    const params = parsePaymentsParams(Object.fromEntries(new URL(req.url).searchParams));
    const rows = await listPaymentsForExport(user, params);
    const csv = paymentsCsv(
      rows.map((r) => ({ ...r, account: r.account.name, date: r.paidAt ?? r.createdAt })),
    );
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(`﻿${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ballocrm-payments-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
