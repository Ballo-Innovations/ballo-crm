import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { invoicesFile, parseFormat } from "@/modules/accountingexport/service";
import {
  listInvoicesForAccounting,
  listInvoicesForExport,
  parseInvoicesParams,
} from "@/modules/invoices/queries";
import { invoicesCsv } from "@/modules/invoices/service";

export const dynamic = "force-dynamic";

/**
 * GET /invoices/export?q=&filter=&format= (E21-16): the invoices the list shows, as CSV. With
 * `format=quickbooks` or `format=sage` (E21-21), the sent and paid ones with their lines, laid
 * out for that package's import.
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    const query = Object.fromEntries(new URL(req.url).searchParams);
    const params = parseInvoicesParams(query);
    const format = parseFormat(query.format);
    const csv = format
      ? invoicesFile(format, await listInvoicesForAccounting(user, params))
      : invoicesCsv(
          (await listInvoicesForExport(user, params)).map((r) => ({
            ...r,
            account: r.account.name,
          })),
        );
    const date = new Date().toISOString().slice(0, 10);
    const name = `ballocrm-invoices-${format ? `${format}-` : ""}${date}.csv`;
    return new NextResponse(`﻿${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
