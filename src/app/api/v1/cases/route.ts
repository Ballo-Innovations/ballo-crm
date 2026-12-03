import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { createCaseFromApi } from "@/modules/cases/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/cases (E19-05): a help desk sends a support case on an account, by API key.
 * Body: accountId, subject, optional body, severity (LOW MEDIUM HIGH CRITICAL, default MEDIUM),
 * contactEmail, source and externalRef. The same source and externalRef again answers 200 with
 * the case already made; a new case answers 201.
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
    const { case: saved, created } = await createCaseFromApi(user, body);
    return NextResponse.json(
      { data: { id: saved.id, status: saved.status, created } },
      { status: created ? 201 : 200 },
    );
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
