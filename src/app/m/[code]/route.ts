import { NextResponse } from "next/server";

import { attachmentHeader } from "@/modules/files/service";
import { openMaterialLink } from "@/modules/materials/queries";
import { downloadName } from "@/modules/materials/service";

export const dynamic = "force-dynamic";

/**
 * GET /m/{code}: proof material a rep sent (E15-09). Public: the code is the key. A PDF or an
 * image opens in the browser, anything else downloads. Retired items still open here.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const item = await openMaterialLink((await params).code).catch(() => "down" as const);
  if (item === "down") {
    return new NextResponse("This file isn't available right now. Try again in a minute.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (!item) {
    return new NextResponse("This link isn't available.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const name = downloadName(item.title, item.mime);
  const inline = item.mime === "application/pdf" || item.mime.startsWith("image/");
  return new NextResponse(Buffer.from(item.body), {
    headers: {
      "Content-Type": item.mime,
      "Content-Disposition": inline
        ? attachmentHeader(name).replace(/^attachment/, "inline")
        : attachmentHeader(name),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}
