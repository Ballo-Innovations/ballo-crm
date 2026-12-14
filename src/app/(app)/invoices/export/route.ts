import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { listInvoicesForExport, parseInvoicesParams } from "@/modules/invoices/queries";
import { invoicesCsv } from "@/modules/invoices/service";

export const dynamic = "force-dynamic";

/** GET /invoices/export?q=&filter= (E21-16): the invoices the list shows, as CSV. */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    const params = parseInvoicesParams(Object.fromEntries(new URL(req.url).searchParams));
    const rows = await listInvoicesForExport(user, params);
    const csv = invoicesCsv(rows.map((r) => ({ ...r, account: r.account.name })));
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(`﻿${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ballocrm-invoices-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
