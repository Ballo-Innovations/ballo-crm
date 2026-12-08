import { SectionHeader } from "@/components/shell/section-header";
import { TeamPicker } from "@/components/teams/team-picker";
import { scopeToTeam } from "@/modules/teams/queries";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import { Crosshair } from "lucide-react";

import { getSessionUser } from "@/lib/auth";
import { getCommitteeView } from "@/modules/abm/queries";
import { can, scopeFor } from "@/lib/rbac";
import { decodeFill } from "@/modules/assist/service";
import { getOpportunityPrefill, getScoreView } from "@/modules/intelligence/queries";
import { tenantDb } from "@/lib/tenant-db";
import {
  getOpportunity,
  getStageConfig,
  listAccountOptions,
  listBoard,
  listLeadOwnerOptions,
} from "@/modules/pipeline/queries";
import {
  canEditOpportunity,
  firstOpenStage,
  isOpenStage,
  parseBoardParams,
} from "@/modules/pipeline/service";
import { STAGE_KEY_PATTERN } from "@/modules/pipeline/types";
import { getUnfinishedDraft } from "@/modules/onboarding/chat-mutations";
import { draftStageConfig } from "@/modules/onboarding/chat-service";
import { isStandardStageList } from "@/modules/pipeline/service";
import { sectorKeys } from "@/modules/sectors/queries";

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
  const params = parseBoardParams(raw, await sectorKeys(user));
  // E18-02: the board for one team, from ?team=; reps have only their own team anyway.
  const team = await scopeToTeam(user, raw.team);
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  // The column a new deal was added from: one of the organisation's open stages, else its first.
  const stages = await getStageConfig(tenantDb(user.organisationId));
  const asked = String(raw.stage ?? "");
  const preset =
    STAGE_KEY_PATTERN.test(asked) && isOpenStage(asked) && stages.some((s) => s.stage === asked)
      ? asked
      : firstOpenStage(stages);
  const canCreate = can(user, "records.edit");
  // An organisation still being set up, whose real stages are not created yet: its empty board
  // shows the stages drafted in the setup chat. Read only; Enter creates the real ones.
  const draftStages = isStandardStageList(stages)
    ? draftStageConfig(await getUnfinishedDraft(user).catch(() => null))
    : null;
  // E4-03: the Score tab. Loaded first because a deal that has never been scored is scored
  // here, and the board and drawer below must show that same score. On failure the tab says
  // there is no score rather than breaking the page.
  const score =
    openId && openId !== "new" ? await getScoreView(user, openId).catch(() => null) : null;
  const [result, deal, accounts, committee] = await Promise.all([
    listBoard(team.user, params).catch(() => "error" as const),
    openId && openId !== "new" ? getOpportunity(user, openId).catch(() => "error" as const) : null,
    openId && canCreate ? listAccountOptions(user) : [],
    // E3-02: the committee map and its editor; on failure the drawer keeps its read-only list.
    openId && openId !== "new" ? getCommitteeView(user, openId).catch(() => null) : null,
  ]);
  // E5-03: "Create opportunity" on a recommendation opens the new-deal form prefilled (TC-42).
  const prefill =
    openId === "new" &&
    canCreate &&
    typeof raw.account === "string" &&
    typeof raw.product === "string"
      ? await getOpportunityPrefill(user, raw.account, raw.product).catch(() => null)
      : null;
  // E5-13: "Edit in form" on Brutus's confirm card opens the new-deal form with its values.
  const fill =
    openId === "new" && canCreate
      ? decodeFill("deal", typeof raw.fill === "string" ? raw.fill : undefined)
      : null;
  const canEditDeal = !!deal && deal !== "error" && canEditOpportunity(user, deal);
  // Managers and admins may hand an open deal to someone else; reps get an empty list.
  const owners = canEditDeal ? await listLeadOwnerOptions(user).catch(() => []) : [];

  return (
    <>
      <SectionHeader
        actions={
          <>
            <TeamPicker teams={user.role === "REP" ? [] : team.teams} value={team.teamId} />
            <Link
              href="/pipeline/focus"
              className="bg-card hover:bg-line inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors"
            >
              <Crosshair aria-hidden className="size-4" />
              Focus List
            </Link>
          </>
        }
      />
      <PipelineBoard
        params={params}
        result={result}
        userId={user.id}
        editScope={scopeFor(user.role, "records.edit")}
        openId={openId}
        deal={deal}
        preset={preset}
        accounts={accounts}
        owners={owners}
        canCreate={canCreate}
        canContract={can(user, "contracts.send")}
        canEditDeal={canEditDeal}
        committee={committee}
        score={score}
        prefill={prefill}
        fill={fill}
        dealTab={raw.tab === "score" ? "score" : "overview"}
        layout={raw.view === "list" ? "list" : "board"}
        draftStages={draftStages}
      />
    </>
  );
}
