import { scriptForKey } from "@/modules/sitevisits/queries";

export const dynamic = "force-dynamic";

/**
 * GET /t.js?k=<site key> (E17-06): the script an organisation pastes into its website. Public.
 * An unknown key is 404. Cached for five minutes, so switching tracking off or the banner on
 * reaches every visitor soon after.
 */
export async function GET(request: Request) {
  const key = new URL(request.url).searchParams.get("k") ?? "";
  const script = await scriptForKey(key).catch(() => null);
  if (script === null)
    return new Response("/* Unknown site key. */", { status: 404, headers: TYPE });
  return new Response(script, {
    headers: {
      ...TYPE,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const TYPE = { "Content-Type": "application/javascript; charset=utf-8" };
