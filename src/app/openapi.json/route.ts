import { NextResponse } from "next/server";

import { buildOpenApiDocument } from "@/modules/cims/openapi";

/**
 * GET /openapi.json: the OpenAPI 3.1 document, generated from the zod schemas (E8-04).
 * Public on purpose (security doc): integrators read it before they hold a key.
 */
export function GET() {
  return NextResponse.json(buildOpenApiDocument());
}
