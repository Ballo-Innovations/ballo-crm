import { forbidden, redirect } from "next/navigation";

import { KitLibraryView } from "@/components/saleskit/kit-library";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getKitLibrary } from "@/modules/saleskit/queries";
import { kitSectionFrom, parseKitOpen } from "@/modules/saleskit/service";

export const metadata = { title: "Kit library" };

/**
 * /pipeline/kit (page review, 16 Dec 2026): the Kit library. What each deal's Sales kit tab
 * finds, the gaps to fill, and the battlecards, playbook and materials themselves. Everyone who
 * sees records reads it (old /competitors, /playbook and /materials links land here); the menu
 * tab shows for those who keep the kit, and `can` in the library says who changes which part.
 */
export default async function KitLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fpipeline%2Fkit");
  if (!can(user, "records.view")) forbidden();
  const raw = await searchParams;
  const library = await getKitLibrary(user).catch(() => "error" as const);
  return (
    <KitLibraryView
      library={library}
      section={kitSectionFrom(raw.section, library === "error" || library.competitorsOn)}
      open={parseKitOpen(raw.open)}
      product={typeof raw.product === "string" ? raw.product : null}
    />
  );
}
