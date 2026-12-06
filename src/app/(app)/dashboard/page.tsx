import { SectionHeader } from "@/components/shell/section-header";
import { Suspense } from "react";
import { TodayBriefing, TodayColumns } from "@/components/dashboards/today-panel";
import type { Metadata } from "next";
import { Term } from "@/components/shared/term";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Banknote, CalendarRange, Crosshair, Percent, Timer, TrendingUp } from "lucide-react";

import { ForecastChart } from "@/components/charts/forecast-chart";
import { VsiTable } from "@/components/dashboards/vsi-table";
import { TourChart } from "@/components/charts/tour-chart";
import { getIndustryView } from "@/modules/industry/queries";
import { SectorName } from "@/components/sectors/sectors-provider";
import { PinnedReports } from "@/components/reports/pinned-reports";
import { KpiCard } from "@/components/shared/kpi-card";
import { GradeBadge } from "@/components/shared/pills";
import { getSessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { getExecutiveDashboard, getVsi } from "@/modules/dashboards/queries";
import { formatCycle, formatRate } from "@/modules/dashboards/service";

import { DashboardLoadError } from "./dashboard-error";

export const metadata: Metadata = { title: "Dashboard" };

/**
 * Executive dashboard (E6-01): the KPI strip (total ARR, weighted pipeline, this quarter's
 * forecast, win rate, average deal cycle) and the monthly forecast of closed, commit and best
 * case. Roles without "Dashboards: executive" (sales reps, legal) get the way into their own
 * work instead.
 */
export default async function DashboardPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fdashboard");
  const fmt = await formatterFor(user.organisationId);
  // E20-10: the visit is named in the organisation's words.
  const visit = (await getIndustryView(user.organisationId)).vocabulary.labels.engagementType
    .DC_TOUR;
  // E20-06: no forecast panels while the organisation has the forecast switched off.
  const showForecast = !(await getIndustryView(user.organisationId)).disabledFeatures.includes(
    "forecast",
  );

  if (!can(user, "dashboards.executive")) {
    return (
      <>
        <SectionHeader />
        <section className="bg-card rounded-card flex flex-col items-start gap-3 p-4 md:p-[26px]">
          <h2 className="text-lg font-semibold">Your day starts in the pipeline</h2>
          <p className="text-mute max-w-[56ch] text-sm">
            The executive dashboard is for managers. Your Focus List ranks the deals to work today,
            and Pipeline shows everything you and your team have open.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/pipeline/focus"
              className="bg-ink text-shell inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold hover:opacity-90"
            >
              <Crosshair aria-hidden className="size-4" />
              Focus List
            </Link>
            <Link
              href="/pipeline"
              className="border-ink hover:bg-soft inline-flex h-11 items-center rounded-full border-[1.5px] px-5 text-sm font-semibold"
            >
              Pipeline
            </Link>
            <Link
              href="/dashboard/sales"
              className="border-ink hover:bg-soft inline-flex h-11 items-center rounded-full border-[1.5px] px-5 text-sm font-semibold"
            >
              Sales dashboard
            </Link>
          </div>
        </section>
        <PinnedReports user={user} />
      </>
    );
  }

  const data = await Promise.all([getExecutiveDashboard(user), getVsi(user)])
    .then(([dashboard, vsi]) => ({ ...dashboard, vsi }))
    .catch(() => "error" as const);
  if (data === "error") {
    return (
      <>
        <SectionHeader />
        <DashboardLoadError />
      </>
    );
  }
  const { kpis, forecast, vsi, topAccounts, tour } = data;

  return (
    <>
      <div className="flex flex-col gap-3">
        <SectionHeader />
      </div>
      <Suspense fallback={null}>
        <TodayBriefing user={user} />
      </Suspense>
      <section
        aria-label="Key figures"
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5"
      >
        <div data-testid="kpi-arr">
          <KpiCard
            icon={Banknote}
            highlight
            value={fmt.valueCompact(kpis.arr)}
            label={
              fmt.unit ? (
                `${fmt.unit.many} won`
              ) : (
                <>
                  Total <Term k="arr" />
                </>
              )
            }
          />
        </div>
        <div data-testid="kpi-pipeline">
          <KpiCard
            icon={TrendingUp}
            value={fmt.valueCompact(kpis.weightedPipeline)}
            label={`Weighted pipeline, ${kpis.openDeals} open ${kpis.openDeals === 1 ? "deal" : "deals"}`}
            href="/pipeline"
          />
        </div>
        {showForecast && (
          <div data-testid="kpi-forecast">
            <KpiCard
              icon={CalendarRange}
              value={
                <>
                  {fmt.valueCompact(kpis.quarter.commit)}
                  <span className="text-mute text-base font-semibold">
                    {" "}
                    / {fmt.valueCompact(kpis.quarter.best)}
                  </span>
                </>
              }
              label={
                <>
                  Forecast {kpis.quarter.label}: <Term k="commit">likely</Term> /{" "}
                  <Term k="bestCase">possible</Term>
                </>
              }
            />
          </div>
        )}
        <div data-testid="kpi-winrate">
          <KpiCard
            icon={Percent}
            value={formatRate(kpis.winRate)}
            label={
              <>
                <Term k="winRate" />
                {`, ${kpis.closedLast12Months.won} won of ${kpis.closedLast12Months.won + kpis.closedLast12Months.lost} closed in 12 months`}
              </>
            }
          />
        </div>
        <div data-testid="kpi-cycle" className="col-span-2 md:col-span-1">
          <KpiCard
            icon={Timer}
            value={formatCycle(kpis.avgCycleDays)}
            label="Average deal cycle, created to won"
          />
        </div>
      </section>

      <Suspense fallback={null}>
        <TodayColumns user={user} />
      </Suspense>

      {showForecast && (
        <section
          aria-labelledby="forecast-h"
          className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
        >
          <div>
            <h2 id="forecast-h" className="text-lg font-semibold">
              Forecast by month
            </h2>
            <p className="text-mute max-w-[70ch] text-sm">
              A year, by expected close month. Closed is what was won. Likely is the weighted value
              of open Gold and Platinum deals; possible is the weighted value of every open deal, so
              likely is always part of it.
            </p>
          </div>
          <ForecastChart months={forecast} />
        </section>
      )}

      {showForecast && (
        <section
          aria-labelledby="vsi-h"
          className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
        >
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="vsi-h" className="text-lg font-semibold">
                Vertical Sales Index
              </h2>
              <p className="text-mute text-sm">
                Sectors ranked by annual recurring revenue, with the change in rank this quarter.
              </p>
            </div>
            <Link
              href="/forecast"
              className="bg-soft hover:bg-line rounded-full px-3.5 py-2 text-[13px] font-semibold"
            >
              Open Forecast
            </Link>
          </div>
          <VsiTable rows={vsi} currency={fmt.currency} linkToSector />
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <section
          aria-labelledby="top-h"
          className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
        >
          <div>
            <h2 id="top-h" className="text-lg font-semibold">
              Top accounts
            </h2>
            <p className="text-mute text-sm">
              By annual recurring revenue, with the grade of each account&apos;s biggest open deal.
            </p>
          </div>
          {topAccounts.length ? (
            <ol className="flex flex-col gap-1.5">
              {topAccounts.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/accounts?open=${a.id}`}
                    data-testid="top-account"
                    className="bg-soft hover:bg-line flex items-center gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                  >
                    <span className="bg-card grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums">
                      {a.rank}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{a.name}</span>
                      <span className="text-mute block truncate text-xs">
                        <SectorName sector={a.sector} />
                        {a.biggestDeal ? ` · ${a.biggestDeal.name}` : " · no open deal"}
                      </span>
                    </span>
                    {a.biggestDeal && (
                      <GradeBadge
                        grade={a.biggestDeal.grade}
                        score={a.biggestDeal.score || undefined}
                      />
                    )}
                    <span className="w-16 shrink-0 text-right text-sm font-bold tabular-nums">
                      {fmt.valueCompact(a.arr)}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-mute text-sm">No account has recurring revenue yet.</p>
          )}
        </section>

        <section
          aria-labelledby="tour-h"
          className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
        >
          <div>
            <h2 id="tour-h" className="text-lg font-semibold">
              {visit} and win rate
            </h2>
            <p className="text-mute text-sm">
              Share of closed deals that were won (%), with a {visit.toLowerCase()} against without
              one.
            </p>
          </div>
          <TourChart tour={tour} visit={visit} />
        </section>
      </div>
      <PinnedReports user={user} />
    </>
  );
}
