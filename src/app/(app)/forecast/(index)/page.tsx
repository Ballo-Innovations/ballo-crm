import { PageSettings } from "@/app/(app)/settings/page-settings";
import { SectionHeader } from "@/components/shell/section-header";
import { TeamPicker } from "@/components/teams/team-picker";
import { scopeToTeam } from "@/modules/teams/queries";
import { Suspense } from "react";
import { CampaignPrompts } from "@/components/campaigns/campaign-prompts";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ForecastChart } from "@/components/charts/forecast-chart";
import { ScenarioPlanner } from "@/components/forecast/scenario-planner";
import { VsiTable } from "@/components/dashboards/vsi-table";
import { SnapshotsSection } from "@/components/snapshots/snapshots-section";
import { TargetsSection } from "@/components/targets/targets-section";
import { getSessionUser } from "@/lib/auth";
import { getOrganisationLocale } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { getExecutiveDashboard, getVsi } from "@/modules/dashboards/queries";
import { getScenarioData } from "@/modules/forecast-scenarios/queries";
import { getSnapshots } from "@/modules/snapshots/queries";
import { getTargets } from "@/modules/targets/queries";

import { DashboardLoadError } from "../../dashboard/dashboard-error";

export const metadata: Metadata = { title: "Forecast" };

/**
 * Forecast (E6-02): the scenario planner for this quarter on top (design Forecast C2: presets,
 * win rates by grade, slip and per-deal choices, live against the target), then targets and
 * attainment per rep (E17-03), then the Vertical Sales Index, sectors ranked by recurring revenue with growth,
 * weighted pipeline, rank movement against last quarter and penetration, above the monthly
 * forecast. The planner works for everyone: a manager plans the company, a rep their own deals
 * against their own target (as Targets does). The sector index and the monthly forecast are
 * company-wide figures, so they follow the executive dashboard's permission.
 *
 * It sits in the `(index)` route group so its loading.tsx does not cover the sector drilldown:
 * a streamed page cannot change its status, and the drilldown must answer 404 and 403.
 */
export default async function ForecastPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fforecast");
  const raw = await searchParams;
  const param = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : null);
  const tp = param("tp");
  const sfrom = param("sfrom");
  const sto = param("sto");
  // E17-03: targets for the chosen period; a rep sees their own. E18-02: for one team (?team=).
  const team = await scopeToTeam(user, raw.team);
  const teamPicker =
    user.role === "REP" ? null : <TeamPicker teams={team.teams} value={team.teamId} />;
  const targets = await getTargets(team.user, tp).catch(() => "error" as const);
  const targetsSection =
    targets === "error" ? (
      <DashboardLoadError />
    ) : (
      <TargetsSection view={targets} keep={{ sfrom, sto, team: team.teamId }} />
    );
  // Forecast C2: the planner, on the user's own deals unless they see the whole company.
  const scenario = await getScenarioData(user).catch(() => "error" as const);
  const planner =
    scenario === "error" ? (
      <DashboardLoadError />
    ) : (
      <ScenarioPlanner data={scenario} userId={user.id} />
    );

  if (!can(user, "dashboards.executive")) {
    return (
      <>
        <SectionHeader
        actions={
          <div className="flex items-center gap-2">
            {teamPicker}
            <PageSettings user={user} page="/forecast" raw={raw} />
          </div>
        }
      />
        {planner}
        {targetsSection}
        <section className="bg-card rounded-card flex flex-col items-start gap-3 p-4 md:p-[26px]">
          <h2 className="text-lg font-semibold">The sector index is for managers</h2>
          <p className="text-mute max-w-[56ch] text-sm">
            It ranks every sector by revenue across the whole company. Your own deals and their
            weighted values are in Pipeline.
          </p>
          <Link
            href="/pipeline"
            className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold hover:opacity-90"
          >
            Go to Pipeline
          </Link>
        </section>
      </>
    );
  }

  const data = await Promise.all([
    getVsi(user),
    getExecutiveDashboard(user),
    // E17-04: what changed between two snapshots, and last quarter's accuracy.
    getSnapshots(user, { from: sfrom, to: sto }).catch(() => "error" as const),
  ]).catch(() => "error" as const);
  if (data === "error") {
    return (
      <>
        <SectionHeader
        actions={
          <div className="flex items-center gap-2">
            {teamPicker}
            <PageSettings user={user} page="/forecast" raw={raw} />
          </div>
        }
      />
        <DashboardLoadError />
      </>
    );
  }
  const [vsi, { forecast }, snapshots] = data;

  return (
    <>
      <SectionHeader
        actions={
          <div className="flex items-center gap-2">
            {teamPicker}
            <PageSettings user={user} page="/forecast" raw={raw} />
          </div>
        }
      />
      {planner}
      <Suspense fallback={null}>
        <CampaignPrompts
          user={user}
          keys={["closing_deals", "stalled_deals", "at_risk"]}
          title="Strengthen the forecast"
        />
      </Suspense>
      {targetsSection}
      {snapshots === "error" ? (
        <DashboardLoadError />
      ) : (
        <SnapshotsSection
          view={snapshots}
          keep={{ tp }}
          locale={await getOrganisationLocale(user.organisationId)}
        />
      )}
      <section
        aria-labelledby="vsi-h"
        className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="vsi-h" className="text-lg font-semibold">
            Vertical Sales Index
          </h2>
          <p className="text-mute max-w-[72ch] text-sm">
            Sectors ranked by annual recurring revenue (a year). The arrow shows the change in rank
            since the start of this quarter. Growth compares with the start of the quarter (QoQ) and
            the same day last year (YoY). Penetration is the share of a sector&apos;s accounts that
            already buy from us.
          </p>
        </div>
        <VsiTable
          rows={vsi}
          currency={(await getOrganisationLocale(user.organisationId)).currency}
          linkToSector
        />
      </section>
      <section
        aria-labelledby="forecast-h"
        className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="forecast-h" className="text-lg font-semibold">
            Forecast by month
          </h2>
          <p className="text-mute max-w-[70ch] text-sm">
            A year, by expected close month: what was won, the weighted value of open Gold and
            Platinum deals (likely), and of every open deal (possible).
          </p>
        </div>
        <ForecastChart months={forecast} />
      </section>
    </>
  );
}
