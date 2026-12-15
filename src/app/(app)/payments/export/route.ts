import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { parseFormat, paymentsFile } from "@/modules/accountingexport/service";
import {
  listPaymentsForAccounting,
  listPaymentsForExport,
  parsePaymentsParams,
} from "@/modules/payments/queries";
import { paymentsCsv } from "@/modules/payments/service";

export const dynamic = "force-dynamic";

/**
 * GET /payments/export?q=&account= (E21-15): the payments the list shows, as CSV. With
 * `account`, that account's statement. With `format=quickbooks` or `format=sage` (E21-21), the
 * payments that were received, laid out for that package's import.
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    const query = Object.fromEntries(new URL(req.url).searchParams);
    const params = parsePaymentsParams(query);
    const format = parseFormat(query.format);
    const csv = format
      ? paymentsFile(format, await listPaymentsForAccounting(user, params))
      : paymentsCsv(
          (await listPaymentsForExport(user, params)).map((r) => ({
            ...r,
            account: r.account.name,
            date: r.paidAt ?? r.createdAt,
          })),
        );
    const date = new Date().toISOString().slice(0, 10);
    const name = `ballocrm-payments-${format ? `${format}-` : ""}${date}.csv`;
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
