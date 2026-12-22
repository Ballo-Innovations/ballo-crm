import { PageSettings } from "@/app/(app)/settings/page-settings";
import { SectionHeader } from "@/components/shell/section-header";
import { TeamPicker } from "@/components/teams/team-picker";
import { scopeToTeam } from "@/modules/teams/queries";
import { Suspense } from "react";
import { CampaignPrompts } from "@/components/campaigns/campaign-prompts";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { decodeFill } from "@/modules/assist/service";
import {
  getLead,
  getLeadListSummary,
  listAccountOptions,
  listLeadBoard,
  listLeadOwnerOptions,
  listLeads,
} from "@/modules/pipeline/queries";
import { canEditLead, leadPageSort, parseLeadListParams } from "@/modules/pipeline/service";
import {
  countSuggested,
  getLeadReview,
  getReviewLead,
  listReviewLeads,
} from "@/modules/leadgen/queries";
import { parseReviewParams } from "@/modules/leadgen/service";
import { RESTORE_ROLES } from "@/modules/leadgen/types";
import { sectorKeys } from "@/modules/sectors/queries";

import { DuplicatesTab } from "@/components/duplicates/duplicates-tab";
import { listDuplicates } from "@/modules/duplicates/queries";

import { LeadsList } from "./leads-list";
import { LeadsTabs } from "./leads-tabs";
import { ReviewQueue } from "./review-queue";
import { CaptureView, captureSections, type CaptureSection } from "./capture/capture-view";
import { ImportsSection } from "./capture/imports-section";
import { ProspectorSection } from "./capture/prospector-section";
import { ProspectorStrip } from "./capture/prospector-strip";

export const metadata: Metadata = { title: "Leads" };

/**
 * Leads (E1-01): search, status and sector filters, pages, all in the URL. `?open=new` opens
 * the drawer to add a lead; `?open=<id>` edits one. Reps see their team's leads and the
 * unassigned pool; they change their own and the pool. `?view=suggested` (or `rejected`) is the
 * review queue (E13-08), for anyone who can change leads. The list puts the lead owed a reply
 * first; `?layout=board` shows the statuses as columns (page review of 16 Dec 2026).
 */
export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fleads");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const reviews = can(user, "records.edit");
  const suggestedCount = reviews ? await countSuggested(user).catch(() => null) : null;

  // Lead capture: forms and QR codes, imports, the AI prospector.
  if (reviews && raw.view === "capture") {
    const sections = captureSections(user);
    const section = sections.find((s) => s === raw.section) ?? (sections[0] as CaptureSection);
    return (
      <>
        <SectionHeader
          tabs={<LeadsTabs view="capture" suggested={suggestedCount} />}
          actions={<PageSettings user={user} page="/leads" raw={raw} />}
        />
        <CaptureView
          user={user}
          section={section}
          imports={<ImportsSection user={user} />}
          prospector={<ProspectorSection user={user} />}
        />
      </>
    );
  }

  // Duplicates (moved from Settings): likely pairs of leads, contacts or accounts. Admins only.
  if (can(user, "admin.manage") && raw.view === "duplicates") {
    const entity = raw.dt === "contacts" ? "CONTACT" : raw.dt === "accounts" ? "ACCOUNT" : "LEAD";
    return (
      <>
        <SectionHeader
          tabs={<LeadsTabs view="duplicates" suggested={suggestedCount} />}
          actions={<PageSettings user={user} page="/leads" raw={raw} />}
        />
        <DuplicatesTab view={await listDuplicates(user, entity).catch(() => "error" as const)} />
      </>
    );
  }

  // The review queue (E13-08): suggested and rejected leads, only here.
  if (reviews && (raw.view === "suggested" || raw.view === "rejected")) {
    const params = parseReviewParams(raw);
    const [result, detail, review] = await Promise.all([
      listReviewLeads(user, params).catch(() => "error" as const),
      openId ? getReviewLead(user, openId).catch(() => "error" as const) : null,
      openId ? getLeadReview(user, openId).catch(() => null) : null,
    ]);
    return (
      <>
        <SectionHeader
          tabs={<LeadsTabs view={params.view} suggested={suggestedCount} />}
          actions={<PageSettings user={user} page="/leads" raw={raw} />}
        />
        {params.view === "suggested" && (
          <Suspense fallback={null}>
            <ProspectorStrip user={user} />
          </Suspense>
        )}
        <ReviewQueue
          key={params.view}
          params={params}
          result={result}
          openId={openId}
          lead={detail}
          review={review}
          canRestore={(RESTORE_ROLES as readonly string[]).includes(user.role)}
        />
      </>
    );
  }

  const layout = raw.layout === "board" ? "board" : "list";
  const params = parseLeadListParams(raw, await sectorKeys(user));
  // E18-02: the list for one team, from ?team=.
  const team = await scopeToTeam(user, raw.team);
  const now = new Date();
  const [result, board, summary, lead] = await Promise.all([
    layout === "list"
      ? listLeads(team.user, { ...params, sort: leadPageSort(params) }).catch(
          () => "error" as const,
        )
      : null,
    layout === "board"
      ? listLeadBoard(team.user, params, { reviews }, now).catch(() => "error" as const)
      : null,
    layout === "list" ? getLeadListSummary(team.user, params, now).catch(() => null) : null,
    openId && openId !== "new" ? getLead(user, openId).catch(() => "error" as const) : null,
  ]);
  const canCreate = can(user, "records.edit");
  const canEdit =
    openId === "new" ? canCreate : !!lead && lead !== "error" && canEditLead(user, lead);
  const [accounts, owners] = await Promise.all([
    canEdit && openId !== "new" ? listAccountOptions(user) : [],
    // the owner picker on each row and card, and the form's Owner field (managers only)
    canCreate ? listLeadOwnerOptions(user) : [],
  ]);

  // E5-13: "Edit in form" on Brutus's confirm card opens the new-lead form with its values.
  const fill =
    openId === "new" && canCreate
      ? decodeFill("lead", typeof raw.fill === "string" ? raw.fill : undefined)
      : null;

  return (
    <>
      <SectionHeader
        tabs={reviews ? <LeadsTabs view="all" suggested={suggestedCount} /> : undefined}
        actions={
          <div className="flex items-center gap-2">
            <TeamPicker teams={user.role === "REP" ? [] : team.teams} value={team.teamId} />
            <PageSettings user={user} page="/leads" raw={raw} />
          </div>
        }
      />
      <Suspense fallback={null}>
        <CampaignPrompts
          user={user}
          keys={["new_leads", "lead_follow_up", "lead_close_out"]}
          title="Lead campaigns"
        />
      </Suspense>
      <LeadsList
        layout={layout}
        params={params}
        result={result}
        board={board}
        summary={summary}
        openId={openId}
        lead={lead}
        canCreate={canCreate}
        canEdit={canEdit}
        canChange={canCreate}
        canMessage={can(user, "engagement.log")}
        reviews={reviews}
        viewer={{ id: user.id, role: user.role, reportIds: user.reportIds ?? null }}
        accounts={accounts}
        owners={owners}
        teamId={team.teamId}
        serverNow={now.getTime()}
        fill={fill}
      />
    </>
  );
}
