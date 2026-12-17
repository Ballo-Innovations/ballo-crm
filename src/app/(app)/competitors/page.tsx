import { redirect } from "next/navigation";

import { legacyKitHref } from "@/modules/saleskit/service";

/**
 * /competitors moved into the Kit library under Pipeline (page review, 16 Dec 2026): old links and
 * saved bookmarks land on the matching section, with the item they named open.
 */
export default async function CompetitorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(legacyKitHref("competitors", await searchParams));
}
