import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { createLeadFromApi } from "@/modules/pipeline/intake/handler";

export const dynamic = "force-dynamic";

const STATUS_FOR = {
  CREATED: 201,
  MERGED: 200,
  DUPLICATE: 200,
  EXISTING_CONTACT: 200,
  // E13-46: on the do-not-contact list; accepted, nothing stored.
  SUPPRESSED: 200,
} as const;

/**
 * POST /api/v1/leads/intake (E9-09): a website backend or another system sends a lead with an API key.
 * Body: `{ company?, contactName?, email?, phone?, sector?, message?, source?, externalId?,
 * channel?: "API" | "WEB_FORM" }`, with an email or a phone. Runs the lead intake: 201 for a new
 * lead; 200 when it was added to an open lead, was a repeat `externalId`, or came from a contact.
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
    const out = await createLeadFromApi(user, body);
    if (out.kind === "REJECTED")
      throw new AppError("VALIDATION", "Send an email or a phone number.");
    return NextResponse.json({ data: out }, { status: STATUS_FOR[out.kind] });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
