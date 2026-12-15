import { PageSettings } from "@/app/(app)/settings/page-settings";
import { SectionHeader } from "@/components/shell/section-header";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { BriefingCard } from "@/components/dashboards/briefing-card";
import { getSessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { CalibrationReport } from "@/components/calibration/calibration-report";
import { HeadToHeadCard } from "@/components/competitors/head-to-head";
import { CompetitorWinRates } from "@/components/competitors/win-rates";
import { RiskByRepCard } from "@/components/dealrisk/risk-by-rep-card";
import { getCalibration } from "@/modules/calibration/queries";
import { CALIBRATION_ROLES } from "@/modules/calibration/types";
import { getCompetitorWinRates, getHeadToHead } from "@/modules/competitors/queries";
import { riskFlagsByRep } from "@/modules/dealrisk/queries";
import {
  groupInsightsByAccount,
  insightsBriefing,
  weekSummary,
  type WeekSummary,
} from "@/modules/intelligence/insights/board";
import { getInsightBoard, listInsights, parseInsightFilter } from "@/modules/intelligence/queries";

import { WinLossCard } from "@/components/winloss/win-loss-card";
import { getIndustryView } from "@/modules/industry/queries";
import { getWinLoss } from "@/modules/winloss/queries";

import { InsightsFeed, InsightsLoadError } from "./insights-feed";

export const metadata: Metadata = { title: "Intelligence" };

/**
 * Intelligence (E5-06), laid out as the Insights tab (design E): a Brutus briefing on the open
 * insights, this week against last week, the insights grouped under the account they concern
 * (filter by severity in the URL, follow an insight to its records, dismiss it), a head to head
 * on the competitor met most, the competitor win rates and, for managers, calibration.
 */
export default async function IntelligencePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fintelligence");
  if (!can(user, "records.view")) forbidden();

  const params = await searchParams;
  const filter = parseInsightFilter(params);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const range = { from: one(params.cfrom), to: one(params.cto) };
  const calibrates = CALIBRATION_ROLES.includes(user.role);
  const now = new Date();
  const [fmt, feed, winRates, h2h, calibration, winLoss, industry, risk] = await Promise.all([
    formatterFor(user.organisationId),
    // Every open insight: the briefing and the week count them all; the board filters.
    listInsights(user, { severity: null }, now)
      .then(async (f) => ({
        ...f,
        board: await getInsightBoard(
          user,
          f.items.flatMap((i) => (i.accountId ? [i.accountId] : [])),
          now,
        ),
      }))
      .catch(() => "error" as const),
    getCompetitorWinRates(user, range).catch(() => "error" as const),
    getHeadToHead(user, range).catch(() => "error" as const),
    // E16-07: managers and admins only.
    calibrates
      ? getCalibration(user, { from: one(params.calfrom), to: one(params.calto) }).catch(
          () => "error" as const,
        )
      : null,
    // E21-10: why deals are won and lost.
    getWinLoss(user, now).catch(() => "error" as const),
    getIndustryView(user.organisationId),
    // E16-06: deal risk flags by rep, for managers and admins.
    calibrates ? riskFlagsByRep(user).catch(() => "error" as const) : null,
  ]);
  const winLossWords = {
    deals: industry.vocabulary.nouns.deal.many.toLowerCase(),
    groups: industry.vocabulary.nouns.sector.many.toLowerCase(),
  };

  let top: React.ReactNode;
  if (feed === "error") {
    top = <InsightsLoadError />;
  } else {
    const accounts = feed.board.accounts.map((a) => ({
      ...a,
      atStakeLabel: fmt.moneyCompact(a.atStake),
    }));
    const { groups, across } = groupInsightsByAccount(
      feed.items,
      new Map(accounts.map((a) => [a.id, a])),
    );
    const week = weekSummary(feed.items, feed.board.dismissedThisWeek, now);
    const brief = insightsBriefing(groups, across, week, fmt.moneyCompact);
    const lead = groups[0]?.account;
    top = (
      <>
        <BriefingCard
          headline={brief.headline}
          detail={brief.detail}
          ring={
            week.total > 0
              ? {
                  value: week.open.WARNING / week.total,
                  label: String(week.total),
                  caption: "open",
                  aria: `${week.total} open insights, ${week.open.WARNING} of them warnings`,
                }
              : undefined
          }
          question="Which of these insights matter most this week, and why?"
          next={
            lead
              ? { label: `Open ${lead.name}`, href: `/accounts?open=${lead.id}` }
              : h2h && h2h !== "error"
                ? { label: "Head to head", href: "#head-to-head" }
                : undefined
          }
        />
        <WeekStrip
          week={week}
          since={fmt.date(week.since, { year: false })}
          flagged={groups.length}
          accountsTotal={feed.board.accountsTotal}
        />
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <InsightsFeed
            items={feed.items}
            counts={feed.counts}
            accounts={accounts}
            severity={filter.severity}
            canDismiss={can(user, "records.edit")}
          />
          <div className="flex min-w-0 flex-col gap-4">
            <HeadToHeadCard view={h2h} />
            <CompetitorWinRates view={winRates} />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <SectionHeader actions={<PageSettings user={user} page="/intelligence" raw={params} />} />
        <p className="text-mute max-w-[62ch] text-sm">
          What the rules noticed in the pipeline, accounts, engagement and contracts, by the account
          it concerns. Refreshed every night.
        </p>
      </div>
      {top}
      {feed === "error" && (
        <>
          <HeadToHeadCard view={h2h} />
          <CompetitorWinRates view={winRates} />
        </>
      )}
      {risk && <RiskByRepCard view={risk} />}
      <WinLossCard view={winLoss} words={winLossWords} />
      {calibration && <CalibrationReport view={calibration} />}
    </>
  );
}

/** This week against last week: open now, new this week, accounts flagged, dismissed. */
function WeekStrip({
  week,
  since,
  flagged,
  accountsTotal,
}: {
  week: WeekSummary;
  since: string;
  flagged: number;
  accountsTotal: number;
}) {
  const tiles: { key: string; label: string; value: number; caption: string }[] = [
    {
      key: "open",
      label: "Open now",
      value: week.total,
      caption: `${week.open.WARNING} warnings, ${week.open.OPPORTUNITY} opportunities, ${week.open.INFO} info`,
    },
    {
      key: "new",
      label: "New this week",
      value: week.newThisWeek,
      caption: `since ${since}; ${week.carriedOver} still open from before`,
    },
    {
      key: "accounts",
      label: "Accounts flagged",
      value: flagged,
      caption: `of ${accountsTotal} you can see`,
    },
    {
      key: "dismissed",
      label: "Dismissed this week",
      value: week.dismissedThisWeek,
      caption: "and still dismissed",
    },
  ];
  return (
    <section
      aria-label="This week against last week"
      className="grid grid-cols-2 gap-3 md:grid-cols-4"
    >
      {tiles.map((t, i) => (
        <div
          key={t.key}
          data-testid={`week-${t.key}`}
          className={
            i === 0
              ? "bg-signal text-signal-fg rounded-card p-4 md:p-5"
              : "bg-card rounded-card p-4 md:p-5"
          }
        >
          <p
            className={
              i === 0
                ? "text-xs font-semibold tracking-[0.06em] uppercase opacity-70"
                : "text-mute text-xs font-semibold tracking-[0.06em] uppercase"
            }
          >
            {t.label}
          </p>
          <p className="mt-1 text-[28px] leading-none font-bold tabular-nums">{t.value}</p>
          <p className={i === 0 ? "mt-1.5 text-xs opacity-70" : "text-mute mt-1.5 text-xs"}>
            {t.caption}
          </p>
        </div>
      ))}
    </section>
  );
}
