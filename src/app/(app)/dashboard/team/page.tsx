import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Activity, AlarmClock, Percent, Trophy } from "lucide-react";

import { SectionHeader } from "@/components/shell/section-header";
import { AppButton } from "@/components/shared/app-button";
import { KpiCard } from "@/components/shared/kpi-card";
import { TeamPicker } from "@/components/teams/team-picker";
import { getSessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { getIndustryView } from "@/modules/industry/queries";
import { word } from "@/modules/industry/service";
import { canSetTargets } from "@/modules/targets/queries";
import { formatAttainment } from "@/modules/targets/service";
import {
  mostStale,
  shownColumns,
  targetsNote,
  type Scorecard,
  type ScoreColumn,
} from "@/modules/teams/performance";
import { getTeamPerformance } from "@/modules/teams/performance-queries";
import { scopeToTeam } from "@/modules/teams/queries";

import { DashboardLoadError } from "../dashboard-error";

export const metadata: Metadata = { title: "Team performance" };

const pct = (n: number | null) => (n === null ? "-" : `${Math.round(n * 100)}%`);
const days = (n: number | null) => (n === null ? "-" : `${n} ${n === 1 ? "day" : "days"}`);
const num = "px-3 py-2.5 text-right tabular-nums last:rounded-r-2xl";
/** Each figure's heading and what it counts, in the organisation's word for a deal. */
const heads = (deal: string, deals: string): Record<ScoreColumn, [string, string]> => ({
  won: ["Won", `Value of ${deals} won in the period`],
  target: ["Target", "Target for the period"],
  attained: ["Attained", "Won over target"],
  winRate: ["Win rate", `Won over won plus lost, ${deals} closed in the period`],
  avgDeal: ["Avg value", `Average value of a won ${deal}`],
  daysToWin: ["Days to win", `Average days from a ${deal}'s creation to its win`],
  open: ["Open", `Open ${deals} and their weighted value`],
  stale: ["Stale", `Open ${deals} with no activity for more than 14 days`],
  activity: ["Activity", "Calls, meetings, emails and notes logged in the last 30 days"],
  overdue: ["Overdue", "Tasks past their due date and not done"],
});

/**
 * Dashboard, Team (E18-02): how each team and each person is doing for a month or quarter:
 * won against target, win rate, deal size, time to win, open and stale pipeline, logged
 * activity and overdue tasks. A manager of a team sees their team tree; ?team= narrows it.
 * Page review: only the figures someone has are shown, one line says who has no target (with
 * Set targets), and the page leads with who has the most stale deals.
 */
export default async function TeamPerformancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fdashboard%2Fteam");
  if (!can(user, "dashboards.executive")) forbidden();
  const raw = await searchParams;
  const tp = typeof raw.tp === "string" ? raw.tp : null;
  const team = await scopeToTeam(user, raw.team);
  const [data, fmt, industry] = await Promise.all([
    getTeamPerformance(team.user, tp).catch(() => "error" as const),
    formatterFor(user.organisationId),
    getIndustryView(user.organisationId),
  ]);
  const header = <SectionHeader actions={<TeamPicker teams={team.teams} value={team.teamId} />} />;
  if (data === "error") {
    return (
      <>
        {header}
        <DashboardLoadError />
      </>
    );
  }
  const money = (n: number | null) => (n === null ? "-" : fmt.valueCompact(n));
  const { total, period } = data;
  const v = industry.vocabulary;
  const deal = word(v, "deal", { lower: true });
  const deals = word(v, "deal", { plural: true, lower: true });
  const HEAD = heads(deal, deals);

  // Only the figures someone in view has, the same columns in both tables.
  const cols = shownColumns([...data.teams.map((t) => t.card), ...data.people]);
  const tableWidth = { minWidth: 200 + cols.length * 78 };
  const stale = mostStale(data.people);
  // Targets are set on the Forecast page, so the prompt goes with the forecast.
  const forecastOn = !industry.disabledFeatures.includes("forecast");
  const noTargets = forecastOn ? targetsNote(data.people, period.label) : null;
  const setTargetsHref = `/forecast?tp=${encodeURIComponent(period.key)}${
    team.teamId ? `&team=${encodeURIComponent(team.teamId)}` : ""
  }#targets-h`;

  const CELL: Record<ScoreColumn, (c: Scorecard) => [string, ReactNode]> = {
    won: (c) => [cn(num, "font-bold"), money(c.won)],
    target: (c) => [num, money(c.target)],
    attained: (c) => [num, formatAttainment(c.attainment)],
    winRate: (c) => [num, pct(c.winRate)],
    avgDeal: (c) => [num, money(c.avgDeal)],
    daysToWin: (c) => [num, days(c.avgCycleDays)],
    open: (c) => [num, `${c.openCount} · ${money(c.openWeighted)}`],
    stale: (c) => [cn(num, c.stale > 0 && "font-semibold"), c.stale],
    activity: (c) => [num, c.activities30],
    overdue: (c) => [cn(num, c.overdue > 0 && "text-danger font-semibold"), c.overdue],
  };
  const figures = (c: Scorecard) =>
    cols.map((col) => {
      const [className, value] = CELL[col](c);
      return (
        <td key={col} className={className}>
          {value}
        </td>
      );
    });
  const head = (first: string) => (
    <thead>
      <tr className="text-mute text-left text-xs">
        <th scope="col" className="px-3 py-1 font-medium">
          {first}
        </th>
        {cols.map((col) => (
          <th
            key={col}
            scope="col"
            title={HEAD[col][1]}
            className="px-3 py-1 text-right font-medium"
          >
            {HEAD[col][0]}
          </th>
        ))}
      </tr>
    </thead>
  );
  const noFigures = (
    <p className="bg-soft rounded-2xl px-4 py-6 text-center text-sm" data-no-figures>
      No figures for {period.label} yet. They show here once your people win or work on {deals}.
    </p>
  );

  return (
    <>
      {header}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-mute max-w-[70ch] text-sm">
          {period.label}. Won counts {deals} won in the period; activity and overdue tasks are as of
          today. Open the Team tab in Settings to change who is in which team.
        </p>
        <form method="get" className="flex items-center gap-2" aria-label="Period">
          {team.teamId && <input type="hidden" name="team" value={team.teamId} />}
          <label className="text-[13px] font-semibold" htmlFor="tp">
            Period
          </label>
          <select
            id="tp"
            name="tp"
            defaultValue={period.key}
            className="bg-card h-10 rounded-full px-3 text-sm"
          >
            {data.periods.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
          <AppButton type="submit" size="sm" variant="secondary">
            Show
          </AppButton>
        </form>
      </div>

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          icon={Trophy}
          highlight
          value={money(total.won)}
          label={
            total.target === null
              ? `Won, ${total.wonCount} ${total.wonCount === 1 ? deal : deals}`
              : `Won, ${formatAttainment(total.attainment)} of ${money(total.target)}`
          }
        />
        <KpiCard icon={Percent} value={pct(total.winRate)} label="Win rate in the period" />
        <KpiCard
          icon={Activity}
          value={String(total.activities30)}
          label="Activities logged, last 30 days"
        />
        <KpiCard
          icon={AlarmClock}
          value={String(total.overdue)}
          label={`Overdue tasks · ${total.stale} stale ${total.stale === 1 ? deal : deals}`}
        />
      </section>

      {(stale || noTargets) && (
        <section
          aria-label="Worth a look first"
          className="bg-card rounded-card divide-line flex flex-col divide-y px-4 md:px-[26px]"
        >
          {stale && (
            <p
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 text-sm"
              data-most-stale
            >
              <span>
                <span className="font-semibold">{stale.name}</span> has the most stale {deals}:{" "}
                <span className="tabular-nums">
                  {stale.stale} of {stale.total}
                </span>
                .
              </span>
              <Link href={`/pipeline?owner=${stale.userId}`} className="font-semibold underline">
                Open their {deals}
              </Link>
            </p>
          )}
          {noTargets && (
            <p
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 text-sm"
              data-targets-note
            >
              <span>{noTargets}</span>
              {canSetTargets(user) && (
                <Link href={setTargetsHref} className="font-semibold underline">
                  Set targets
                </Link>
              )}
            </p>
          )}
        </section>
      )}

      {data.teams.length > 0 && (
        <section
          aria-labelledby="teams-perf-h"
          className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
        >
          <div>
            <h2 id="teams-perf-h" className="text-lg font-semibold">
              By team
            </h2>
            <p className="text-mute text-sm">
              A team counts its own people and those of the teams inside it.
            </p>
          </div>
          {cols.length === 0 ? (
            noFigures
          ) : (
            <div className="overflow-x-auto">
              <table
                aria-label={`Teams, ${period.label}`}
                className="w-full border-separate border-spacing-y-1.5 text-sm"
                style={tableWidth}
              >
                {head("Team")}
                <tbody>
                  {data.teams.map((t) => (
                    <tr key={t.teamId} className="bg-soft" data-team-perf={t.name}>
                      <th
                        scope="row"
                        className="rounded-l-2xl px-3 py-2.5 text-left font-semibold"
                        style={{ paddingLeft: 12 + t.depth * 20 }}
                      >
                        <Link href={`/dashboard/team?team=${t.teamId}`} className="hover:underline">
                          {t.name}
                        </Link>
                        <span className="text-mute block text-xs font-normal">
                          {t.people} {t.people === 1 ? "person" : "people"}
                          {t.managerName ? ` · ${t.managerName}` : ""}
                        </span>
                      </th>
                      {figures(t.card)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section
        aria-labelledby="people-perf-h"
        className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="people-perf-h" className="text-lg font-semibold">
            By person
          </h2>
          <p className="text-mute text-sm">
            Reps and managers, most won first. A name opens their {deals} on the{" "}
            {word(v, "pipeline")}.
          </p>
        </div>
        {data.people.length === 0 ? (
          <p className="bg-soft rounded-2xl px-4 py-6 text-center text-sm">
            Nobody sells in this view yet. Add reps in Settings, Users, then put them in a team.
          </p>
        ) : cols.length === 0 ? (
          noFigures
        ) : (
          <div className="overflow-x-auto">
            <table
              aria-label={`People, ${period.label}`}
              className="w-full border-separate border-spacing-y-1.5 text-sm"
              style={tableWidth}
            >
              {head("Person")}
              <tbody>
                {data.people.map((p) => (
                  <tr key={p.userId} className="bg-soft" data-person-perf={p.name}>
                    <th scope="row" className="rounded-l-2xl px-3 py-2.5 text-left font-semibold">
                      <Link href={`/pipeline?owner=${p.userId}`} className="hover:underline">
                        {p.name}
                      </Link>
                      <span className="text-mute block text-xs font-normal">
                        {p.team ?? "No team"}
                      </span>
                    </th>
                    {figures(p)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
