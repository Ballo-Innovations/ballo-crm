import { SectionHeader } from "@/components/shell/section-header";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { CalibrationReport } from "@/components/calibration/calibration-report";
import { CompetitorWinRates } from "@/components/competitors/win-rates";
import { getCalibration } from "@/modules/calibration/queries";
import { CALIBRATION_ROLES } from "@/modules/calibration/types";
import { getCompetitorWinRates } from "@/modules/competitors/queries";
import { listInsights, parseInsightFilter } from "@/modules/intelligence/queries";

import { InsightsFeed, InsightsLoadError } from "./insights-feed";

export const metadata: Metadata = { title: "Intelligence" };

/**
 * Intelligence (E5-06): the automated insights feed. Rules read the pipeline, accounts,
 * engagement and contracts every night and say what a person would miss. Filter by severity
 * (in the URL), follow an insight to the records behind it, or dismiss it.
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
  const calibrates = CALIBRATION_ROLES.includes(user.role);
  const [feed, winRates, calibration] = await Promise.all([
    listInsights(user, filter).catch(() => "error" as const),
    getCompetitorWinRates(user, { from: one(params.cfrom), to: one(params.cto) }).catch(
      () => "error" as const,
    ),
    // E16-07: managers and admins only.
    calibrates
      ? getCalibration(user, { from: one(params.calfrom), to: one(params.calto) }).catch(
          () => "error" as const,
        )
      : null,
  ]);

  return (
    <>
      <div className="flex flex-col gap-2">
        <SectionHeader />
        <p className="text-mute max-w-[62ch] text-sm">
          What the rules noticed in the pipeline, accounts, engagement and contracts. Refreshed
          every night.
        </p>
      </div>
      {feed === "error" ? (
        <InsightsLoadError />
      ) : (
        <InsightsFeed
          feed={feed}
          severity={filter.severity}
          canDismiss={can(user, "records.edit")}
        />
      )}
      <CompetitorWinRates view={winRates} />
      {calibration && <CalibrationReport view={calibration} />}
    </>
  );
}
