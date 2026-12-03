import { redirect } from "next/navigation";

import { CompetitorsManager } from "@/components/competitors/competitors-manager";
import { getSessionUser } from "@/lib/auth";
import { listCompetitors } from "@/modules/competitors/queries";
import { COMPETITOR_EDITORS } from "@/modules/competitors/types";

export const metadata = { title: "Competitors" };

/**
 * /competitors (E15-07): the organisation's competitors and their battlecards. Everyone reads
 * them; admins and managers keep them. Deals name competitors from this list.
 */
export default async function CompetitorsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcompetitors");
  const competitors = await listCompetitors(user).catch(() => "error" as const);
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Competitors</h1>
      <CompetitorsManager
        competitors={competitors}
        canEdit={COMPETITOR_EDITORS.includes(user.role)}
      />
    </>
  );
}
