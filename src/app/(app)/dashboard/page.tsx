import { SectionHeader } from "@/components/shell/section-header";
import { Suspense } from "react";
import { TodayBriefing, TodayColumns } from "@/components/dashboards/today-panel";
import type { Metadata } from "next";
import { Term } from "@/components/shared/term";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  AlarmClock,
  Banknote,
  CalendarRange,
  Crosshair,
  Layers,
  Package,
  Pencil,
  Percent,
  Timer,
  TrendingUp,
  Trophy,
  UserPlus,
  Users,
} from "lucide-react";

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

import { cn } from "@/lib/utils";
import { isKpiKey, type KpiKey } from "@/modules/dashboards/kpis";
import {
  dashboardKpisFor,
  getKpiFigures,
  getOwnFigures,
  ownFigureOptions,
  type KpiFigures,
} from "@/modules/dashboards/kpi-settings";

import { DashboardTab } from "./figures-editor";

import { DashboardLoadError } from "./dashboard-error";

// Columns at full width, so a short list still fills the row.
const KPI_GRID: Record<number, string> = {
  1: "xl:grid-cols-1",
  2: "xl:grid-cols-2",
  3: "xl:grid-cols-3",
  4: "xl:grid-cols-4",
  5: "xl:grid-cols-5",
  6: "xl:grid-cols-6",
};
// The test ids the strip always had, kept for the B2B five.
const KPI_TESTID: Record<KpiKey, string> = {
  arr: "kpi-arr",
  pipeline: "kpi-pipeline",
  forecast: "kpi-forecast",
  winRate: "kpi-winrate",
  cycle: "kpi-cycle",
  newLeads: "kpi-new-leads",
  conversion: "kpi-conversion",
  wonThisMonth: "kpi-won-month",
  openPipeline: "kpi-open-pipeline",
  engagementWeek: "kpi-engagement-week",
  attendance: "kpi-attendance",
  overdueFollowUps: "kpi-overdue",
  revenue: "kpi-revenue",
  collected: "kpi-collected",
};

export const metadata: Metadata = { title: "Dashboard" };

/**
 * Executive dashboard (E6-01): the KPI strip (total ARR, weighted pipeline, this quarter's
 * forecast, win rate, average deal cycle) and the monthly forecast of closed, commit and best
 * case. Roles without "Dashboards: executive" (sales reps, legal) get the way into their own
 * work instead.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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

  // E21-03: the organisation's own figures, in its order; the B2B default is the strip as it was.
  const storedKeys = await dashboardKpisFor(user.organisationId);
  const figures = await getKpiFigures(user, storedKeys).catch(() => ({}) as KpiFigures);
  // Figures built from its own stages, groups and offerings; one about something since
  // removed is left out.
  const ownCards = new Map(
    (await getOwnFigures(user, storedKeys).catch(() => [])).map((c) => [c.key, c]),
  );
  const kpiKeys = storedKeys.filter((k) => isKpiKey(k) || ownCards.has(k));
  const ownIcon = { stage: Layers, sector: Users, product: Package } as const;
  const nouns = (await getIndustryView(user.organisationId)).vocabulary.nouns;
  const many = (n: { many: string }) => n.many.toLowerCase();
  const cards: Record<KpiKey, () => React.ReactNode> = {
    arr: () => (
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
    ),
    pipeline: () => (
      <KpiCard
        icon={TrendingUp}
        value={fmt.valueCompact(kpis.weightedPipeline)}
        label={`Weighted pipeline, ${kpis.openDeals} open ${kpis.openDeals === 1 ? "deal" : "deals"}`}
        href="/pipeline"
      />
    ),
    forecast: () => (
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
    ),
    winRate: () => (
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
    ),
    cycle: () => (
      <KpiCard
        icon={Timer}
        value={formatCycle(kpis.avgCycleDays)}
        label="Average deal cycle, created to won"
      />
    ),
    newLeads: () => (
      <KpiCard
        icon={UserPlus}
        value={figures.newLeads ?? "-"}
        label={`New ${many(nouns.lead)}, last 30 days`}
        href="/leads"
      />
    ),
    conversion: () => (
      <KpiCard
        icon={Percent}
        value={formatRate(figures.conversion ?? null)}
        label={`Conversion, ${many(nouns.lead)} from the last 90 days`}
      />
    ),
    wonThisMonth: () => (
      <KpiCard
        icon={Trophy}
        value={fmt.valueCompact(figures.wonThisMonth?.value ?? 0)}
        label={`${figures.wonThisMonth?.count ?? 0} ${many(nouns.deal)} won this month`}
      />
    ),
    openPipeline: () => (
      <KpiCard
        icon={TrendingUp}
        value={fmt.valueCompact(figures.openPipeline?.value ?? 0)}
        label={`Open pipeline, ${figures.openPipeline?.count ?? 0} open ${many(nouns.deal)}`}
        href="/pipeline"
      />
    ),
    engagementWeek: () => (
      <KpiCard
        icon={Activity}
        value={figures.engagementWeek ?? "-"}
        label="Calls, visits and messages logged this week"
      />
    ),
    attendance: () => (
      <KpiCard
        icon={Users}
        value={figures.attendance?.checkIns ?? "-"}
        label={
          figures.attendance?.events
            ? `Check-ins at ${figures.attendance.events} ${many(nouns.event)} in 30 days, ${figures.attendance.perEvent} each`
            : `Check-ins, no ${many(nouns.event)} in the last 30 days`
        }
        href="/events"
      />
    ),
    overdueFollowUps: () => (
      <KpiCard
        icon={AlarmClock}
        value={figures.overdueFollowUps ?? "-"}
        label="Follow-ups overdue"
        href="/tasks"
      />
    ),
    revenue: () => (
      <KpiCard
        icon={Banknote}
        value={fmt.valueCompact(figures.revenue ?? 0)}
        label="Won in the last 12 months"
      />
    ),
    collected: () => (
      <KpiCard
        icon={Banknote}
        value={fmt.moneyCompact(figures.collected?.thisMonth ?? 0)}
        label={`Collected this month, ${fmt.moneyCompact(figures.collected?.lastMonth ?? 0)} last month`}
        href="/payments?tab=payments"
      />
    ),
  };

  // The figures are chosen here, on the dashboard itself (moved from Settings). Admins only.
  const admin = can(user, "admin.manage");
  const editing = admin && (await searchParams).edit === "figures";

  return (
    <>
      <div className="flex flex-col gap-3">
        <SectionHeader
          actions={
            admin && !editing ? (
              <Link
                href="/dashboard?edit=figures"
                className="bg-card hover:bg-soft ml-auto inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold"
              >
                <Pencil aria-hidden className="size-4" />
                Edit figures
              </Link>
            ) : undefined
          }
        />
      </div>
      {editing && (
        <DashboardTab
          kpis={await dashboardKpisFor(user.organisationId).catch(() => "error" as const)}
          own={await ownFigureOptions(user.organisationId).catch(() => [])}
        />
      )}
      <Suspense fallback={null}>
        <TodayBriefing user={user} />
      </Suspense>
      <section
        aria-label="Key figures"
        className={cn("grid grid-cols-2 gap-3 md:grid-cols-3", KPI_GRID[kpiKeys.length])}
      >
        {kpiKeys.map((key, i) => (
          <div
            key={key}
            data-testid={isKpiKey(key) ? KPI_TESTID[key] : "kpi-own"}
            className={cn(
              i === kpiKeys.length - 1 && kpiKeys.length % 2 === 1 && "col-span-2 md:col-span-1",
            )}
          >
            {isKpiKey(key)
              ? cards[key]()
              : ownCards.has(key) && (
                  <KpiCard
                    icon={ownIcon[ownCards.get(key)!.type]}
                    value={ownCards.get(key)!.value}
                    label={ownCards.get(key)!.label}
                    href={ownCards.get(key)!.href}
                  />
                )}
          </div>
        ))}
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
