import { SectionHeader } from "@/components/shell/section-header";
import { TeamPicker } from "@/components/teams/team-picker";
import { scopeToTeam } from "@/modules/teams/queries";
import type { Grade } from "@prisma/client";
import { Hourglass, Percent, TrendingUp, Trophy } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { FunnelSection } from "@/components/funnel/funnel-section";
import { BriefingCard } from "@/components/dashboards/briefing-card";
import { KpiCard } from "@/components/shared/kpi-card";
import { getSessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { initials } from "@/lib/text";
import { getSalesDashboard } from "@/modules/dashboards/queries";
import {
  formatRate,
  leadToWon,
  quarterLeaderboard,
  quarterTotals,
  salesBriefing,
  STALE_AFTER_DAYS,
} from "@/modules/dashboards/service";
import { getFunnel } from "@/modules/funnel/queries";
import { formatDays } from "@/modules/funnel/service";
import { wonToLive } from "@/modules/handover/queries";
import { getIndustryView } from "@/modules/industry/queries";
import { word } from "@/modules/industry/service";
import { getStageLabels } from "@/modules/pipeline/queries";
import { MAIN_PIPELINE } from "@/modules/pipeline/types";
import { formatAttainment } from "@/modules/targets/service";
import { canSetTargets } from "@/modules/targets/queries";

import { DashboardLoadError } from "../dashboard-error";

export const metadata: Metadata = { title: "Sales dashboard" };

const card = "bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]";

/**
 * Sales dashboard (E6-05), laid out as design "Sales A": the Brutus card on stale deals and the
 * quarter against target, a KPI strip, then pipeline by stage, the conversion funnel and grades on
 * the left and the rep leaderboard and stale deals on the right. A rep sees their team's deals,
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
  // E18-02: the dashboard, funnel and leaderboard for one team, from ?team=.
  const team = await scopeToTeam(user, sp.team);
  const [data, live, funnel] = await Promise.all([
    getSalesDashboard(team.user).catch(() => "error" as const),
    wonToLive(team.user).catch(() => null),
    getFunnel(team.user, {
      from: one("ffrom"),
      to: one("fto"),
      ownerId: one("fowner"),
      sector: one("fsector"),
      source: one("fsource"),
      pipeline: one("fpipeline"),
      drill: one("fd"),
    }).catch(() => "error" as const),
  ]);
  const STAGE_LABEL = await getStageLabels(user);
  const pipelineWord = word((await getIndustryView(user.organisationId)).vocabulary, "pipeline");
  const heading = (
    <div className="flex flex-col gap-3">
      <SectionHeader
        actions={<TeamPicker teams={user.role === "REP" ? [] : team.teams} value={team.teamId} />}
      />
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
  // Page review (E22-05): with more than one pipeline in view, each pipeline's stages and funnel
  // steps sit under its name; with one, nothing is added.
  const pipelineName = new Map(data.pipelines.map((p) => [p.key, p.name]));
  const pipelineHeading = (key: string | undefined, before: string | undefined, i: number) =>
    data.pipelines.length > 1 && (i === 0 || key !== before) ? (
      <span className="text-mute mt-1 mb-1.5 block text-xs font-semibold" data-pipeline-heading>
        {pipelineName.get(key ?? MAIN_PIPELINE) ?? key}
      </span>
    ) : null;
  const widestStage = Math.max(1, ...data.stages.map((s) => s.total));
  const board = quarterLeaderboard(data.leaderboard, data.quarterTargets?.byOwner);
  const quarterLabel = data.quarterTargets?.label ?? "this quarter";
  const mine = user.role === "REP";
  const qt = quarterTotals(data.quarterTargets?.byOwner);
  const conversion = leadToWon(data.funnel);
  const briefing = salesBriefing({
    stale: data.stale,
    staleCount: data.staleCount,
    labels: STAGE_LABEL,
    money: fmt.valueCompact,
    quarter: data.quarterTargets ? { label: data.quarterTargets.label, ...qt } : null,
  });

  return (
    <>
      {heading}
      <BriefingCard
        headline={briefing.headline}
        detail={briefing.detail}
        ring={briefing.ring}
        question="Which deals have gone quiet, and what should we do about them?"
        next={
          data.staleCount
            ? { label: "See stale deals", href: "#stale-h" }
            : { label: "Open Pipeline", href: "/pipeline" }
        }
      />
      <p className="text-mute -mb-1 text-sm">
        {mine
          ? "Your team's deals."
          : team.teamId
            ? `${team.teams.find((t) => t.id === team.teamId)?.name ?? "This team"}'s deals, teams inside it included.`
            : user.reportIds
              ? "Your teams' deals."
              : "Every team's deals."}{" "}
        Values are a year.
      </p>

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div data-testid="kpi-open">
          <KpiCard
            icon={TrendingUp}
            highlight
            value={fmt.valueCompact(data.open.total)}
            label={`Open pipeline, ${data.open.count} open ${data.open.count === 1 ? "deal" : "deals"}`}
            href="/pipeline"
          />
        </div>
        <div data-testid="kpi-won-quarter">
          <KpiCard
            icon={Trophy}
            value={fmt.valueCompact(qt.closed)}
            label={`Won ${data.quarterTargets?.label ?? "this quarter"}${qt.target !== null ? `, target ${fmt.valueCompact(qt.target)}` : ""}`}
          />
        </div>
        <div data-testid="kpi-conversion">
          <KpiCard
            icon={Percent}
            value={formatRate(conversion.rate)}
            label={`Lead to won, ${conversion.won} of ${conversion.entered} deals`}
          />
        </div>
        <div data-testid="kpi-stale">
          <KpiCard
            icon={Hourglass}
            value={
              <span className={data.staleCount ? "text-danger" : undefined}>{data.staleCount}</span>
            }
            label={`Stale deals, no activity for ${STALE_AFTER_DAYS}+ days`}
            href={data.staleCount ? "#stale-h" : undefined}
          />
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <section aria-labelledby="stages-h" className={card}>
            <CardHead
              id="stages-h"
              title="Pipeline by stage"
              aside="value · deals"
              hint="Open deals in each stage. The same totals as the columns on Pipeline."
            />
            <ul aria-label="Pipeline by stage" className="flex flex-col gap-2.5">
              {data.stages.map((s, i) => (
                <li key={s.stage} data-testid="stage-row" data-stage={s.stage}>
                  {pipelineHeading(s.pipeline, data.stages[i - 1]?.pipeline, i)}
                  <Link
                    href={s.pipeline ? `/pipeline?pipeline=${s.pipeline}` : "/pipeline"}
                    className="hover:bg-soft -mx-2 grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 rounded-xl px-2 py-1 sm:grid-cols-[8rem_1fr_auto]"
                  >
                    <span className="truncate text-sm">{STAGE_LABEL[s.stage]}</span>
                    <Meter value={s.total / widestStage} />
                    <span className="text-right text-sm leading-tight tabular-nums">
                      <b>
                        <span data-testid="stage-total">{fmt.valueCompact(s.total)}</span> ·{" "}
                        <span data-testid="stage-count">{s.count}</span>
                      </b>
                      <span className="text-mute block text-xs">
                        w <span data-testid="stage-weighted">{fmt.valueCompact(s.weighted)}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="text-mute border-line border-t pt-3 text-xs">
              Open pipeline{" "}
              <b className="text-ink tabular-nums">{fmt.valueCompact(data.open.total)}</b> across{" "}
              {data.open.count}, weighted{" "}
              <b className="text-ink tabular-nums" data-testid="open-weighted">
                {fmt.valueCompact(data.open.weighted)}
              </b>{" "}
              deals. Weighted (w) is value x stage probability, lifted or lowered by each
              deal&apos;s score.
            </p>
          </section>

          <section aria-labelledby="funnel-h" className={card}>
            <CardHead
              id="funnel-h"
              title="Conversion funnel"
              aside="count · moved on"
              hint="Deals that reached each stage, and the share that moved on from the stage before. A lost deal counts at the first stage only."
            />
            <ol aria-label="Conversion funnel" className="flex flex-col gap-2.5">
              {data.funnel.map((f, i) => (
                <li key={`${f.pipeline ?? ""}:${f.step}`} data-testid="funnel-step">
                  {pipelineHeading(f.pipeline, data.funnel[i - 1]?.pipeline, i)}
                  <span className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 sm:grid-cols-[8rem_1fr_auto]">
                    <span className="truncate text-sm">{f.label}</span>
                    <Meter value={f.count / widest} />
                    <span className="text-right text-sm font-bold tabular-nums">
                      {f.count}
                      {f.fromPrevious !== null && ` · ${formatRate(f.fromPrevious)}`}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="grades-h" className={card}>
            <CardHead id="grades-h" title="Grade distribution" aside="open deals" />
            <ul aria-label="Grade distribution" className="flex flex-wrap gap-2">
              {data.grades.map((g) => (
                <li
                  key={g.grade}
                  data-testid="grade-row"
                  title={`${formatRate(g.share)} of open deals`}
                  className={`rounded-full px-3.5 py-1.5 text-sm ${GRADE_CHIP[g.grade]}`}
                >
                  <b className="tabular-nums">{g.count}</b> {GRADE_NAME[g.grade]}
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-4">
          <section aria-labelledby="leaders-h" className={card}>
            <CardHead
              id="leaders-h"
              title="Rep leaderboard"
              aside={`won ${quarterLabel}`}
              hint={
                board.anyTarget
                  ? `By value won in ${quarterLabel}. The bar is progress to each rep's target.`
                  : `By value won in ${quarterLabel}, then over all time.`
              }
            />
            {!board.anyTarget && board.leaders.length > 0 && (
              <p className="bg-soft flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-sm">
                <span>No rep has a {quarterLabel} target yet.</span>
                {canSetTargets(user) && (
                  <Link href="/forecast#targets-h" className="font-semibold underline">
                    Set targets
                  </Link>
                )}
              </p>
            )}
            {board.leaders.length ? (
              <ol aria-label="Rep leaderboard" className="divide-line flex flex-col divide-y">
                {board.leaders.map((r) => (
                  <li
                    key={r.ownerId}
                    data-testid="leader-row"
                    className="flex items-center gap-3 py-2.5"
                  >
                    <span
                      aria-hidden
                      className="text-mute w-4 shrink-0 text-right text-xs font-semibold tabular-nums"
                    >
                      {r.rank}
                    </span>
                    <span
                      aria-hidden
                      className="bg-soft grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold"
                    >
                      {initials(r.owner)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        <span className="sr-only">{r.rank}. </span>
                        {r.owner}
                      </span>
                      <span className="text-mute block truncate text-xs" data-attainment>
                        {r.target !== null
                          ? `${formatAttainment(r.attainment)} of ${fmt.valueCompact(r.target)} target`
                          : board.anyTarget
                            ? "No target set"
                            : `${fmt.valueCompact(r.won)} won over all time`}
                        {` · win rate ${formatRate(r.winRate)} · ${r.openCount} open`}
                      </span>
                      <span className="mt-1.5 block">
                        <Meter value={r.bar} thin />
                      </span>
                    </span>
                    <b
                      className="w-16 shrink-0 text-right text-sm tabular-nums"
                      title={`Won in ${quarterLabel}`}
                    >
                      {fmt.valueCompact(r.quarterWon)}
                    </b>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-mute text-sm">No deals yet, so there is nobody to rank.</p>
            )}
          </section>

          <section aria-labelledby="stale-h" className={`${card} scroll-mt-24`}>
            <CardHead
              id="stale-h"
              title="Stale deals"
              aside={`quiet ${STALE_AFTER_DAYS}+ days`}
              hint={
                data.staleCount > data.stale.length
                  ? `The ${data.stale.length} quietest of ${data.staleCount}.`
                  : undefined
              }
            />
            {data.stale.length ? (
              <ul className="divide-line flex flex-col divide-y">
                {data.stale.map((d) => (
                  <li key={d.id}>
                    <Link
                      href={`/pipeline?open=${d.id}`}
                      data-testid="stale-deal"
                      className="hover:bg-soft -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-2.5 transition-colors"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{d.account}</span>
                        <span className="text-mute block truncate text-xs">
                          {d.name} · {STAGE_LABEL[d.stage]} · {d.owner} ·{" "}
                          {fmt.valueCompact(d.amount)}
                        </span>
                      </span>
                      <span className="bg-danger/10 text-danger shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap">
                        {d.daysQuiet} days quiet
                      </span>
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
        </div>
      </div>

      <FunnelSection
        view={funnel}
        labels={STAGE_LABEL}
        locale={fmt}
        pipelineLabel={pipelineWord}
        params={sp}
      />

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

const GRADE_NAME: Record<Grade, string> = {
  PLATINUM: "Platinum",
  GOLD: "Gold",
  SILVER: "Silver",
  BRONZE: "Bronze",
};
/**
 * As the grade pills: Platinum and Gold solid black, Silver and Bronze soft; the name is always
 * shown. Lime is not a count's colour (page review).
 */
const GRADE_CHIP: Record<Grade, string> = {
  PLATINUM: "bg-ink text-shell",
  GOLD: "bg-ink text-shell",
  SILVER: "bg-soft",
  BRONZE: "bg-soft",
};

function CardHead({
  id,
  title,
  aside,
  hint,
}: {
  id: string;
  title: string;
  aside?: string;
  hint?: string;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {aside && <span className="text-mute shrink-0 text-xs">{aside}</span>}
      </div>
      {hint && <p className="text-mute text-sm">{hint}</p>}
    </div>
  );
}

/** A horizontal meter, 0 to 1. Decorative: the figure beside it carries the value. */
function Meter({ value, thin }: { value: number; thin?: boolean }) {
  return (
    <span
      aria-hidden
      className={`bg-soft block overflow-hidden rounded-full ${thin ? "h-1.5" : "h-2.5"}`}
    >
      <span
        className="bg-ink block h-full rounded-full"
        style={{ width: `${Math.max(value > 0 ? 3 : 0, Math.round(Math.min(1, value) * 100))}%` }}
      />
    </span>
  );
}
