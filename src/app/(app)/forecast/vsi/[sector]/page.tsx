import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { ArrTrendChart, ProductMixChart } from "@/components/charts/sector-charts";
import { WhitespaceMatrix } from "@/components/intelligence/whitespace-matrix";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { getSessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { AppError } from "@/lib/errors";
import { LIFECYCLE_LABEL } from "@/modules/accounts/types";
import { getSectorDrilldown } from "@/modules/dashboards/queries";
import { formatGrowth, formatRate, parseSector } from "@/modules/dashboards/service";
import { getSectorWhitespace } from "@/modules/intelligence/queries";
import { countEnabledRules } from "@/modules/intelligence/rules/queries";
import { getStageLabels } from "@/modules/pipeline/queries";
import { getSectors } from "@/modules/sectors/queries";

import { DashboardLoadError } from "../../../dashboard/dashboard-error";

export const metadata: Metadata = { title: "Sector" };

const card = "bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]";

/**
 * Sector drilldown (E6-03): the sector's place on the index, its accounts, ARR trend, product
 * mix, biggest open deals and whitespace matrix. Opens from a row of the Vertical Sales Index;
 * an account opens in Account 360. Same permission as the executive dashboard.
 */
export default async function SectorPage({ params }: { params: Promise<{ sector: string }> }) {
  const user = await getSessionUser();
  const { sector: slug } = await params;
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(`/forecast/vsi/${slug}`)}`);
  if (!can(user, "dashboards.executive")) forbidden();
  const fmt = await formatterFor(user.organisationId);
  // The link names the sector by its key (E12-15), so it keeps working after a rename.
  const sectors = await getSectors(user);
  const sector = parseSector(
    slug,
    sectors.map((s) => s.key),
  );
  if (!sector) notFound();
  const name = sectors.find((s) => s.key === sector)?.name ?? sector;

  const data = await Promise.all([
    getSectorDrilldown(user, sector),
    getSectorWhitespace(user, sector),
    // E12-20: with no rule switched on nothing is recommended; the section says so.
    countEnabledRules(user),
  ]).catch((err: unknown) =>
    // An archived sector with no accounts has no place on the index.
    err instanceof AppError && err.code === "NOT_FOUND" ? ("missing" as const) : ("error" as const),
  );
  if (data === "missing") notFound();

  const STAGE_LABEL = await getStageLabels(user);

  const back = (
    <Link
      href="/forecast"
      className="text-mute hover:text-ink inline-flex w-fit items-center gap-1.5 text-sm font-medium"
    >
      <ArrowLeft aria-hidden className="size-4" />
      Forecast
    </Link>
  );
  if (data === "error") {
    return (
      <>
        <div className="flex flex-col gap-2">
          {back}
          <h1 className="text-[26px] font-bold tracking-tight">{name}</h1>
        </div>
        <DashboardLoadError />
      </>
    );
  }
  const [d, whitespace, rulesOn] = data;

  return (
    <>
      <div className="flex flex-col gap-2">
        {back}
        <h1 className="text-[26px] font-bold tracking-tight">{name}</h1>
        <dl data-testid="sector-summary" className="flex flex-wrap gap-2 text-sm">
          {[
            ["Rank", `${d.vsi.rank} of ${d.ranked}`],
            ["ARR", fmt.moneyCompact(d.vsi.arr)],
            ["QoQ", formatGrowth(d.vsi.growthQoQ)],
            ["YoY", formatGrowth(d.vsi.growthYoY)],
            ["Weighted pipeline", fmt.moneyCompact(d.vsi.pipeline)],
            ["Penetration", formatRate(d.vsi.penetration)],
          ].map(([k, v]) => (
            <div key={k} className="bg-card flex items-baseline gap-1.5 rounded-full px-3.5 py-1.5">
              <dt className="text-mute text-xs">{k}</dt>
              <dd className="font-bold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="trend-h" className={card}>
          <div>
            <h2 id="trend-h" className="text-lg font-semibold">
              ARR trend
            </h2>
            <p className="text-mute text-sm">
              Annual recurring revenue at the end of each month, a year. A rising line is new
              services; a drop is a service that ended.
            </p>
          </div>
          <ArrTrendChart points={d.trend} />
        </section>
        <section aria-labelledby="mix-h" className={card}>
          <div>
            <h2 id="mix-h" className="text-lg font-semibold">
              Product mix
            </h2>
            <p className="text-mute text-sm">
              Where the sector&apos;s recurring revenue comes from today, by product.
            </p>
          </div>
          <ProductMixChart slices={d.mix} />
        </section>
      </div>

      <section aria-labelledby="accounts-h" className={card}>
        <h2 id="accounts-h" className="text-lg font-semibold">
          Accounts
        </h2>
        {d.accounts.length ? (
          <ul className="flex flex-col gap-1.5">
            {d.accounts.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/accounts?open=${a.id}`}
                  data-testid="sector-account"
                  className="bg-soft hover:bg-line flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{a.name}</span>
                    <span className="text-mute block text-xs">
                      {[
                        a.city,
                        LIFECYCLE_LABEL[a.lifecycle as keyof typeof LIFECYCLE_LABEL],
                        `${a.openDeals} open ${a.openDeals === 1 ? "deal" : "deals"}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-bold tabular-nums">
                      {fmt.moneyCompact(a.arr)}
                    </span>
                    <span className="text-mute block text-[11px]">ARR</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-mute text-sm">No accounts in this sector yet.</p>
        )}
      </section>

      <section aria-labelledby="deals-h" className={card}>
        <h2 id="deals-h" className="text-lg font-semibold">
          Top opportunities
        </h2>
        {d.topDeals.length ? (
          <ul className="flex flex-col gap-1.5">
            {d.topDeals.map((o) => (
              <li key={o.id}>
                <Link
                  href={`/pipeline?open=${o.id}`}
                  data-testid="sector-deal"
                  className="bg-soft hover:bg-line flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-2xl px-3.5 py-2.5 transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{o.name}</span>
                    <span className="text-mute block text-xs">{o.account}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <Pill>{STAGE_LABEL[o.stage]}</Pill>
                    <GradeBadge grade={o.grade} score={o.score || undefined} />
                    <span className="text-sm font-bold tabular-nums">
                      w {fmt.moneyCompact(o.weightedValue)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-mute text-sm">No open deals in this sector.</p>
        )}
      </section>

      <section aria-labelledby="whitespace-h" className={card}>
        <div>
          <h2 id="whitespace-h" className="text-lg font-semibold">
            Whitespace
          </h2>
          <p className="text-mute max-w-[70ch] text-sm">
            What each account has and what the rules recommend next, with the adoption probability.
            The whitespace value is the list price of everything recommended.
          </p>
          {rulesOn === 0 && (
            <p className="text-mute mt-1 max-w-[70ch] text-sm" data-testid="whitespace-no-rules">
              Your organisation has no recommendation rules switched on, so nothing is recommended
              yet. An admin can add them in Settings, Recommendations.
            </p>
          )}
        </div>
        <WhitespaceMatrix
          matrix={whitespace}
          label={`Whitespace in ${name}`}
          currency={fmt.currency}
        />
      </section>
    </>
  );
}
