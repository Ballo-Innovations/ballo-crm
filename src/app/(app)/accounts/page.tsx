import { PageSettings } from "@/app/(app)/settings/page-settings";
import { SectionHeader } from "@/components/shell/section-header";
import { TeamPicker } from "@/components/teams/team-picker";
import { scopeToTeam } from "@/modules/teams/queries";
import { Suspense } from "react";
import { CampaignPrompts } from "@/components/campaigns/campaign-prompts";
import { Role } from "@prisma/client";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";
import { cookies } from "next/headers";

import { getSessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";
import { openCaseCounts } from "@/modules/cases/queries";
import { can, mayAssignTo } from "@/lib/rbac";
import {
  canEditAccount,
  getAccountEditFields,
  getAccountOverview,
  listAccountOwnerOptions,
  listAccounts,
  listContacts,
  listServices,
  listTimeline,
} from "@/modules/accounts/queries";
import { parseEventTypes, parseListParams } from "@/modules/accounts/service";

import {
  ACCOUNTS_VIEW_COOKIE,
  TIMELINE_PAGE,
  type AccountSection,
} from "@/modules/accounts/types";

import { listAccountDeals, listRecommendations } from "@/modules/intelligence/queries";
import { countEnabledRules } from "@/modules/intelligence/rules/queries";
import { AccountsList } from "./accounts-list";
import { getMarketingConsent } from "@/modules/cims/queries";
import { sectorKeys } from "@/modules/sectors/queries";

export const metadata: Metadata = { title: "Accounts" };

/**
 * Accounts list (E2-01): search, sector/tier/lifecycle filters, sortable columns and pages,
 * all in the URL so a view can be shared. Reps see their team's accounts only (TC-03).
 * `?open=<id>` opens the account in the docked drawer: header and Overview tab (E2-02);
 * `&section=contacts|services|timeline|cases` shows the Contacts (E2-03), Services (E2-04),
 * Timeline (E2-05, `&types=&events=`) or Cases (E19-05) tab. `?open=new` opens the New account
 * form (Quick add).
 */
export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Faccounts");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const openParam = typeof raw.open === "string" && raw.open ? raw.open : null;
  // E21-01: `new-person` opens the New person form.
  const creating = openParam === "new" || openParam === "new-person";
  // An account now has its own page: old `?open=<id>` links (notifications, search, other
  // screens) land there, keeping the tab.
  if (openParam && !creating) {
    const tab = typeof raw.section === "string" ? `?section=${encodeURIComponent(raw.section)}` : "";
    redirect(`/accounts/${encodeURIComponent(openParam)}${tab}`);
  }
  const openId: string | null = null;
  const parsed = parseListParams(raw, await sectorKeys(user));
  // List or cards: the URL wins, else the user's last choice. The cards load next steps.
  const remembered = (await cookies()).get(ACCOUNTS_VIEW_COOKIE)?.value;
  const params =
    !parsed.view && raw.view === undefined && remembered === "cards"
      ? { ...parsed, view: "cards" as const }
      : parsed;
  const canAssign = can(user, "records.edit") && mayAssignTo(user, null);
  // E18-02: the list for one team, from ?team=.
  const team = await scopeToTeam(user, raw.team);
  // Only the New account and New person forms open here now; the account itself has its page.
  const section = "overview" as AccountSection;
  const eventLimit = Math.min(Math.max(Number(raw.events) || TIMELINE_PAGE, TIMELINE_PAGE), 500);
  const [
    result,
    overview,
    contacts,
    services,
    timeline,
    canEdit,
    consent,
    deals,
    recommendations,
    rulesOn,
    assignOwners,
  ] = await Promise.all([
    listAccounts(team.user, params),
    // A failed drawer load shows its own error; it must not take the list down with it.
    openId ? getAccountOverview(user, openId).catch(() => "error" as const) : null,
    openId && section === "contacts"
      ? listContacts(user, openId)
          .then((c) => c ?? [])
          .catch(() => "error" as const)
      : null,
    openId && section === "services"
      ? listServices(user, openId).catch(() => "error" as const)
      : null,
    openId && section === "timeline"
      ? listTimeline(user, openId, {
          types: parseEventTypes(raw.types),
          limit: eventLimit,
        }).catch(() => "error" as const)
      : null,
    openId ? canEditAccount(user, openId).catch(() => false) : false,
    openId && section === "overview" ? getMarketingConsent(user, openId).catch(() => null) : null,
    // E4-04: the account's open deals with their grade badges; without them the tab still works.
    openId && section === "overview" ? listAccountDeals(user, openId).catch(() => []) : [],
    // E5-03: the top three recommendations; null hides the section (not visible, or it failed).
    openId && section === "overview" ? listRecommendations(user, openId).catch(() => null) : null,
    // E12-20: whether any rule is on, so an empty list says why.
    openId && section === "overview" ? countEnabledRules(user).catch(() => 1) : 1,
    // R5: who accounts can be handed to from the bulk bar.
    canAssign ? listAccountOwnerOptions(user).catch(() => []) : [],
  ]);

  // E19-05: the open account's open cases by severity, above the drawer's tabs.
  const openCases =
    openId && overview && overview !== "error"
      ? await openCaseCounts(tenantDb(user.organisationId), openId).catch(() => [])
      : [];

  // Edit account (first-run audit): its starting values, and who it may be handed to.
  const [editFields, owners] = creating
    ? [null, can(user, "records.edit") ? await listAccountOwnerOptions(user).catch(() => []) : []]
    : openId && canEdit && section === "overview"
      ? await Promise.all([
          getAccountEditFields(user, openId).catch(() => null),
          listAccountOwnerOptions(user).catch(() => []),
        ])
      : [null, []];

  return (
    <>
      <SectionHeader
        actions={
          <div className="flex items-center gap-2">
            <TeamPicker teams={user.role === "REP" ? [] : team.teams} value={team.teamId} />
            <PageSettings user={user} page="/accounts" raw={raw} />
          </div>
        }
      />
      <Suspense fallback={null}>
        <CampaignPrompts
          user={user}
          keys={["upsell", "at_risk", "quiet_key_accounts", "win_back"]}
          title="Account campaigns"
        />
      </Suspense>
      <AccountsList
        params={params}
        result={result}
        openId={openParam}
        overview={overview}
        section={section}
        contacts={contacts}
        services={services}
        timeline={timeline}
        canEdit={canEdit}
        consent={consent}
        deals={deals}
        recommendations={recommendations}
        rulesOn={rulesOn > 0}
        canCreateDeal={can(user, "records.edit")}
        canRegenerate={user.role === Role.ADMIN || user.role === Role.MANAGER}
        canContact={can(user, "engagement.log")}
        canSyncEspf={user.role === Role.ADMIN || user.role === Role.MANAGER}
        editFields={editFields}
        owners={owners}
        openCases={openCases}
        view={params.view ?? "list"}
        canAssign={canAssign}
        assignOwners={assignOwners}
      />
    </>
  );
}
