import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { errorResponse } from "@/lib/validation";
import { createLead } from "@/modules/pipeline/mutations";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { sectorKeys } from "@/modules/sectors/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/leads?q&status&page: leads the caller may see, by session or API key. REP and up. */
export async function GET(req: Request) {
  try {
    const user = assertCan(await requireApiUser(req), "records.view");
    const raw = Object.fromEntries(new URL(req.url).searchParams);
    const { rows, total, page, pageCount } = await listLeads(
      user,
      parseLeadListParams(raw, await sectorKeys(user)),
    );
    return NextResponse.json({ data: rows, meta: { total, page, pageCount } });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}

/**
 * POST /api/v1/leads: create one lead, as a rep would in the app (body `LeadInput`). REP and up.
 * To send leads in from another system, with dedupe and matching, use POST /leads/intake.
 */
export async function POST(req: Request) {
  try {
    const user = await requireApiUser(req);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new AppError("VALIDATION", "Send a JSON body.");
    }
    const lead = await createLead(user, body);
    return NextResponse.json({ data: { id: lead.id } }, { status: 201 });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
