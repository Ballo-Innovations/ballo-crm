import { SectionHeader } from "@/components/shell/section-header";
import { Suspense } from "react";
import { TodayList } from "@/components/campaigns/campaign-prompts";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { FunnelSection } from "@/components/funnel/funnel-section";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { getSessionUser } from "@/lib/auth";
import type { Formatter } from "@/lib/format";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { getSalesDashboard } from "@/modules/dashboards/queries";
import { formatRate, STALE_AFTER_DAYS } from "@/modules/dashboards/service";
import type { QuarterAttainment } from "@/modules/dashboards/types";
import { getFunnel } from "@/modules/funnel/queries";
import { formatDays } from "@/modules/funnel/service";
import { wonToLive } from "@/modules/handover/queries";
import { getStageLabels } from "@/modules/pipeline/queries";
import { formatAttainment } from "@/modules/targets/service";

import { DashboardLoadError } from "../dashboard-error";

export const metadata: Metadata = { title: "Sales dashboard" };

const card = "bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]";

/**
 * Sales dashboard (E6-05): pipeline by stage (the kanban's own totals), the conversion funnel,
 * stale deals, the grade distribution and the rep leaderboard. A rep sees their team's deals,
 * a manager everyone's. The funnel (E17-02) is for a date range: a rep's own, a manager's team.
 */
export default async function SalesDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fdashboard%2Fsales");
  if (!can(user, "records.view")) forbidden();
  const fmt = await formatterFor(user.organisationId);

  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? sp[k] : undefined);
  const [data, live, funnel] = await Promise.all([
    getSalesDashboard(user).catch(() => "error" as const),
    wonToLive(user).catch(() => null),
    getFunnel(user, {
      from: one("ffrom"),
      to: one("fto"),
      ownerId: one("fowner"),
      sector: one("fsector"),
      source: one("fsource"),
      drill: one("fd"),
    }).catch(() => "error" as const),
  ]);
  const STAGE_LABEL = await getStageLabels(user);
  const heading = (
    <div className="flex flex-col gap-3">
      <SectionHeader />
    </div>
  );
  if (data === "error") {
    return (
      <>
        {heading}
        <DashboardLoadError />
      </>
    );
  }
  const widest = Math.max(1, ...data.funnel.map((f) => f.count));
  const mine = user.role === "REP";

  return (
    <>
      {heading}
      <p className="text-mute -mt-2 text-sm">
        {mine ? "Your team's deals." : "Every team's deals."} Values are a year.
      </p>
      <Suspense fallback={null}>
        <TodayList user={user} />
      </Suspense>

      <section aria-labelledby="stages-h" className={card}>
        <div>
          <h2 id="stages-h" className="text-lg font-semibold">
            Pipeline by stage
          </h2>
          <p className="text-mute text-sm">
            Open deals in each stage: how many, their value, and their scored weighted value (value
            x stage probability, lifted or lowered by the deal&apos;s score). The same totals as the
            columns on Pipeline.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table
            aria-label="Pipeline by stage"
            className="w-full min-w-[420px] border-separate border-spacing-y-1.5 text-sm"
          >
            <thead>
              <tr className="text-mute text-left text-xs">
                <th scope="col" className="px-3 py-1 font-medium">
                  Stage
                </th>
                <th scope="col" className="px-3 py-1 text-right font-medium">
                  Deals
                </th>
                <th scope="col" className="px-3 py-1 text-right font-medium">
                  Value
                </th>
                <th scope="col" className="px-3 py-1 text-right font-medium">
                  Weighted
                </th>
              </tr>
            </thead>
            <tbody>
              {data.stages.map((s) => (
                <tr key={s.stage} data-testid="stage-row" data-stage={s.stage} className="bg-soft">
                  <th scope="row" className="rounded-l-2xl px-3 py-2.5 text-left font-semibold">
                    <Link href="/pipeline" className="hover:underline">
                      {STAGE_LABEL[s.stage]}
                    </Link>
                  </th>
                  <td data-testid="stage-count" className="px-3 py-2.5 text-right tabular-nums">
                    {s.count}
                  </td>
                  <td data-testid="stage-total" className="px-3 py-2.5 text-right tabular-nums">
                    {fmt.moneyCompact(s.total)}
                  </td>
                  <td
                    data-testid="stage-weighted"
                    className="rounded-r-2xl px-3 py-2.5 text-right font-bold tabular-nums"
                  >
                    {fmt.moneyCompact(s.weighted)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="text-sm font-bold">
                <th scope="row" className="px-3 py-2 text-left">
                  Open pipeline
                </th>
                <td className="px-3 py-2 text-right tabular-nums">{data.open.count}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {fmt.moneyCompact(data.open.total)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {fmt.moneyCompact(data.open.weighted)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="funnel-h" className={card}>
          <div>
            <h2 id="funnel-h" className="text-lg font-semibold">
              Conversion funnel
            </h2>
            <p className="text-mute text-sm">
              Deals that reached each stage, and the share that moved on from the stage before. A
              lost deal counts at Qualify only: how far it got is not recorded.
            </p>
          </div>
          <ol aria-label="Conversion funnel" className="flex flex-col gap-1.5">
            {data.funnel.map((f, i) => (
              <li key={f.step} data-testid="funnel-step" className="flex items-center gap-3">
                <span className="w-20 shrink-0 text-sm font-semibold">{f.label}</span>
                <span className="flex-1">
                  <span
                    className={`flex h-[30px] min-w-[46px] items-center justify-end rounded-full px-3 text-sm font-bold tabular-nums ${i === data.funnel.length - 1 ? "bg-ink text-shell" : "bg-soft"}`}
                    style={{ width: `${Math.max(18, Math.round((f.count / widest) * 100))}%` }}
                  >
                    {f.count}
                  </span>
                </span>
                <span className="text-mute w-12 shrink-0 text-right text-xs tabular-nums">
                  {f.fromPrevious === null ? "" : formatRate(f.fromPrevious)}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="grades-h" className={card}>
          <div>
            <h2 id="grades-h" className="text-lg font-semibold">
              Grade distribution
            </h2>
            <p className="text-mute text-sm">Open deals by maturity grade.</p>
          </div>
          <ul aria-label="Grade distribution" className="flex flex-col gap-2">
            {data.grades.map((g) => (
              <li key={g.grade} data-testid="grade-row" className="flex items-center gap-3">
                <span className="w-24 shrink-0">
                  <GradeBadge grade={g.grade} />
                </span>
                <span className="bg-soft relative h-[22px] flex-1 rounded-full">
                  <span
                    className="bg-ink absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${Math.round(g.share * 100)}%` }}
                  />
                </span>
                <span className="w-20 shrink-0 text-right text-sm tabular-nums">
                  <b>{g.count}</b> <span className="text-mute text-xs">{formatRate(g.share)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="stale-h" className={card}>
          <div>
            <h2 id="stale-h" className="text-lg font-semibold">
              Stale deals
            </h2>
            <p className="text-mute text-sm">
              Open deals with no activity for more than {STALE_AFTER_DAYS} days
              {data.staleCount > data.stale.length
                ? `: the ${data.stale.length} quietest of ${data.staleCount}.`
                : "."}
            </p>
          </div>
          {data.stale.length ? (
            <ul className="flex flex-col gap-1.5">
              {data.stale.map((d) => (
                <li key={d.id}>
                  <Link
                    href={`/pipeline?open=${d.id}`}
                    data-testid="stale-deal"
                    className="bg-soft hover:bg-line flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{d.name}</span>
                      <span className="text-mute block truncate text-xs">
                        {STAGE_LABEL[d.stage]} · {d.owner} · {fmt.moneyCompact(d.amount)}
                      </span>
                    </span>
                    <Pill strong>{d.daysQuiet} days quiet</Pill>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-mute text-sm">
              Nothing is stale: every open deal was touched recently.
            </p>
          )}
        </section>

        <section aria-labelledby="leaders-h" className={card}>
          <div>
            <h2 id="leaders-h" className="text-lg font-semibold">
              Rep leaderboard
            </h2>
            <p className="text-mute text-sm">
              By value won, then weighted pipeline. The target column is this quarter&apos;s closed
              value against the rep&apos;s quarter target.
            </p>
          </div>
          {data.leaderboard.length ? (
            <div className="overflow-x-auto">
              <table
                aria-label="Rep leaderboard"
                className="w-full min-w-[560px] border-separate border-spacing-y-1.5 text-sm"
              >
                <thead>
                  <tr className="text-mute text-left text-xs">
                    <th scope="col" className="px-3 py-1 font-medium">
                      Rep
                    </th>
                    <th scope="col" className="px-3 py-1 text-right font-medium">
                      Won
                    </th>
                    <th scope="col" className="px-3 py-1 text-right font-medium">
                      {data.quarterTargets?.label ?? "Quarter"} target
                    </th>
                    <th scope="col" className="px-3 py-1 text-right font-medium">
                      Win rate
                    </th>
                    <th scope="col" className="px-3 py-1 text-right font-medium">
                      Open
                    </th>
                    <th scope="col" className="px-3 py-1 text-right font-medium">
                      Weighted
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.leaderboard.map((r) => (
                    <tr key={r.ownerId} data-testid="leader-row" className="bg-soft">
                      <th scope="row" className="rounded-l-2xl px-3 py-2.5 text-left font-semibold">
                        <span className="text-mute mr-2 tabular-nums">{r.rank}</span>
                        {r.owner}
                      </th>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums">
                        {fmt.moneyCompact(r.won)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums" data-attainment>
                        <QuarterTarget q={data.quarterTargets?.byOwner[r.ownerId]} fmt={fmt} />
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatRate(r.winRate)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.openCount}</td>
                      <td className="rounded-r-2xl px-3 py-2.5 text-right tabular-nums">
                        {fmt.moneyCompact(r.weightedPipeline)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-mute text-sm">No deals yet, so there is nobody to rank.</p>
          )}
        </section>
      </div>

      <FunnelSection view={funnel} labels={STAGE_LABEL} locale={fmt} />

      {live && (
        <section
          aria-labelledby="live-h"
          className="bg-card rounded-card flex flex-wrap items-end justify-between gap-3 p-4 md:p-[26px]"
          data-won-to-live
        >
          <div>
            <h2 id="live-h" className="text-lg font-semibold">
              Won to live
            </h2>
            <p className="text-mute text-sm">
              Median days from a deal being won to its handover finishing. {live.live} live,{" "}
              {live.open} still onboarding.
            </p>
          </div>
          <span className="text-[28px] font-bold tabular-nums" data-won-to-live-days>
            {live.medianDays === null ? "No handover finished yet" : formatDays(live.medianDays)}
          </span>
        </section>
      )}
    </>
  );
}

/** "62% of K1.2M" against the quarter target, or "No target set" (E17-03). */
function QuarterTarget({ q, fmt }: { q?: QuarterAttainment; fmt: Formatter }) {
  if (!q || q.target === null) return <span className="text-mute">No target set</span>;
  return (
    <span title={`${fmt.moneyCompact(q.closed)} closed this quarter`}>
      {formatAttainment(q.attainment)} of {fmt.moneyCompact(q.target)}
    </span>
  );
}
