import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { getCommitteeView } from "@/modules/abm/queries";
import { can, scopeFor } from "@/lib/rbac";
import { getOpportunity, listAccountOptions, listBoard } from "@/modules/pipeline/queries";
import { canEditOpportunity, parseBoardParams } from "@/modules/pipeline/service";
import { OPEN_STAGES, type OpenStage } from "@/modules/pipeline/types";

import { PipelineBoard } from "./pipeline-board";

export const metadata: Metadata = { title: "Pipeline" };

/**
 * Pipeline (E1-04): the open deals as a board, one column per stage. Drag a card (or focus it
 * and press the arrow keys) to move it; drop on Won or Lost to close it. Search and the owner,
 * grade and sector filters live in the URL.
 */
export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fpipeline");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const params = parseBoardParams(raw);
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const preset = (OPEN_STAGES as readonly string[]).includes(String(raw.stage))
    ? (raw.stage as OpenStage)
    : "QUALIFY";
  const canCreate = can(user, "records.edit");
  const [result, deal, accounts, committee] = await Promise.all([
    listBoard(user, params).catch(() => "error" as const),
    openId && openId !== "new" ? getOpportunity(user, openId).catch(() => "error" as const) : null,
    openId && canCreate ? listAccountOptions(user) : [],
    // E3-02: the committee map and its editor; on failure the drawer keeps its read-only list.
    openId && openId !== "new" ? getCommitteeView(user, openId).catch(() => null) : null,
  ]);
  const canEditDeal = !!deal && deal !== "error" && canEditOpportunity(user, deal);

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Pipeline</h1>
      <PipelineBoard
        params={params}
        result={result}
        userId={user.id}
        editScope={scopeFor(user.role, "records.edit")}
        openId={openId}
        deal={deal}
        preset={preset}
        accounts={accounts}
        canCreate={canCreate}
        canEditDeal={canEditDeal}
        committee={committee}
      />
    </>
  );
}
