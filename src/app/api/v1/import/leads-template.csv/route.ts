import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { tenantDb } from "@/lib/tenant-db";
import { loadDefs } from "@/modules/customfields/queries";
import { errorResponse } from "@/lib/validation";
import { leadTemplateCsv } from "@/modules/csv/service";
import { getSectors } from "@/modules/sectors/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/import/leads-template.csv: the columns a lead import reads, with an example row. */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    // E18-03: the organisation's active lead fields are columns too.
    const defs = await loadDefs(tenantDb(user.organisationId), "LEAD", { activeOnly: true });
    return new NextResponse(`\uFEFF${leadTemplateCsv(await getSectors(user), defs)}`, {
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
