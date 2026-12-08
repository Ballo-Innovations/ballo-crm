"use client";

import { Sparkles } from "lucide-react";

import { useRouter } from "next/navigation";

import { askBrutus } from "@/components/brutus/ask-event";
import { ErrorState } from "@/components/shared/page-states";
import { useVocabulary } from "@/components/industry/industry-provider";
import { formatRate } from "@/modules/dashboards/service";
import {
  CONVERSION_MIN_DEALS,
  type ConversionRate,
  type EngagementConversion,
} from "@/modules/engagement/types";

/**
 * Engagement and won deals (PRD "Experiential engagement analytics"): the win rate of deals
 * closed in the last 12 months, by the experiences the customer had in the six months before
 * the decision (against none of them), and by how many touches they had. One sentence says
 * what it means, and Brutus can be asked to explain it.
 */
export function EngagementConversionCard({ data }: { data: EngagementConversion | "error" }) {
  const labels = useVocabulary().labels.engagementType;
  const router = useRouter();
  if (data === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Engagement and won deals didn't load"
          text="Something went wrong on our side. The event log below still works."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  const rows = [
    ...data.byType.map((t) => ({ key: t.type, label: labels[t.type], rate: t.rate, base: false })),
    { key: "none", label: "None of these", rate: data.noExperience, base: true },
  ]
    .filter((r) => r.rate.won + r.rate.lost > 0)
    .sort(
      (a, b) =>
        Number(a.base) - Number(b.base) ||
        Number(thinRate(a.rate)) - Number(thinRate(b.rate)) ||
        (b.rate.rate ?? 0) - (a.rate.rate ?? 0),
    );
  const peak = Math.max(...data.byTouches.map((b) => b.rate.rate ?? 0), 0.01);
  const takeaway = meaning(data, labels);

  return (
    <section
      aria-labelledby="engagement-conversion-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-5 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl min-w-0">
          <h2 id="engagement-conversion-h" className="text-lg font-semibold">
            Engagement and won deals
          </h2>
          <p className="text-mute text-sm">
            Win rate of deals closed in the last 12 months, by what the customer experienced in the
            six months before the decision.
          </p>
        </div>
        {data.best?.multiple && data.best.multiple > 1 ? (
          <div className="md:text-right">
            <div className="text-[34px] leading-none font-bold tabular-nums">
              {data.best.multiple}×
            </div>
            <div className="text-mute mt-1 text-xs">
              win rate after a {labels[data.best.type].toLowerCase()}
            </div>
          </div>
        ) : (
          <div className="md:text-right">
            <div className="text-[34px] leading-none font-bold tabular-nums">{data.closed}</div>
            <div className="text-mute mt-1 text-xs">closed deals</div>
          </div>
        )}
      </div>

      {data.closed === 0 ? (
        <p className="text-mute py-6 text-center text-sm">
          No deals have closed in the last 12 months, so there is nothing to compare yet.
        </p>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-[3fr_2fr] md:gap-10">
            <div className="flex min-w-0 flex-col gap-3">
              <h3 className="text-mute text-xs font-semibold tracking-wide uppercase">
                By experience
              </h3>
              <ul aria-label="Win rate by experience" className="flex flex-col gap-2.5">
                {rows.map((r) => (
                  <RateBar key={r.key} label={r.label} rate={r.rate} base={r.base} />
                ))}
              </ul>
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <h3 className="text-mute text-xs font-semibold tracking-wide uppercase">
                By number of touches
              </h3>
              <ul
                aria-label="Win rate by number of touches"
                className="grid h-[196px] grid-cols-4 items-end gap-2.5"
              >
                {data.byTouches.map((b) => (
                  <TouchColumn key={b.bucket} label={b.label} rate={b.rate} peak={peak} />
                ))}
              </ul>
            </div>
          </div>

          <div className="bg-soft flex flex-wrap items-center gap-3 rounded-2xl px-3.5 py-3">
            <Sparkles aria-hidden className="size-4 shrink-0" />
            <p data-testid="conversion-meaning" className="min-w-0 flex-1 text-[13px] leading-snug">
              {takeaway}
            </p>
            <button
              type="button"
              onClick={() =>
                askBrutus(
                  "Looking at engagement and won deals, which experiences should we offer next, and to which open deals?",
                )
              }
              className="bg-signal text-signal-fg inline-flex h-9 shrink-0 items-center rounded-full px-4 text-sm font-semibold hover:opacity-90"
            >
              Ask Brutus who to invite
            </button>
          </div>
        </>
      )}
    </section>
  );
}

const thinRate = (r: ConversionRate) => r.won + r.lost < CONVERSION_MIN_DEALS;

function RateBar({ label, rate, base }: { label: string; rate: ConversionRate; base: boolean }) {
  const closed = rate.won + rate.lost;
  const pct = rate.rate === null ? 0 : Math.round(rate.rate * 100);
  const thin = closed < CONVERSION_MIN_DEALS;
  return (
    <li
      title={`${label}: ${rate.won} won and ${rate.lost} lost of ${closed} closed deals`}
      className="grid grid-cols-[minmax(0,7.5rem)_1fr] items-center gap-3"
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-semibold">{label}</span>
        <span className="text-mute text-xs">
          {rate.won} of {closed}
          {thin ? ", few deals" : ""}
        </span>
      </span>
      <div className="bg-soft relative h-[30px] rounded-full">
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${base ? "bg-chart-3" : "bg-ink"} ${thin ? "opacity-50" : ""}`}
          style={{ width: `${Math.max(pct, rate.rate === null ? 0 : 6)}%` }}
        />
        <span
          className={`absolute inset-y-0 flex items-center px-3 text-sm font-bold tabular-nums ${pct >= 22 && !base ? "text-shell left-0" : "right-0"}`}
        >
          {formatRate(rate.rate)}
        </span>
      </div>
    </li>
  );
}

function TouchColumn({ label, rate, peak }: { label: string; rate: ConversionRate; peak: number }) {
  const closed = rate.won + rate.lost;
  const h = rate.rate === null ? 0 : Math.max(8, Math.round((rate.rate / peak) * 100));
  return (
    <li
      title={`${label}: ${rate.won} won and ${rate.lost} lost of ${closed} closed deals`}
      className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5"
    >
      <span className="text-sm font-bold tabular-nums">{formatRate(rate.rate)}</span>
      <div className="bg-soft relative flex w-full max-w-[56px] flex-1 items-end overflow-hidden rounded-[14px]">
        <div className="bg-ink w-full rounded-[14px]" style={{ height: `${h}%` }} />
      </div>
      <span className="text-center text-xs leading-tight font-semibold">{label}</span>
      <span className="text-mute text-[11px]">{closed} deals</span>
    </li>
  );
}

/** One plain sentence from the numbers above; it names nothing the chart does not show. */
function meaning(data: EngagementConversion, labels: Record<string, string>): string {
  const best = data.best;
  if (!best) {
    return "Too few closed deals had a tour, demo, event or meeting to say which works best. Keep logging them.";
  }
  const name = labels[best.type].toLowerCase();
  const touches = data.byTouches.filter((b) => b.rate.won + b.rate.lost >= CONVERSION_MIN_DEALS);
  const rising =
    touches.length >= 2 && (touches.at(-1)!.rate.rate ?? 0) > (touches[0]!.rate.rate ?? 0);
  const lead =
    best.multiple && best.multiple > 1
      ? `Deals where the customer had a ${name} were won ${best.multiple} times as often as deals with no experience.`
      : `A ${name} goes with the highest win rate, ${formatRate(best.rate)}.`;
  return `${lead}${rising ? " More touches before the decision also go with more wins." : ""} Offer a ${name} early on the deals that matter.`;
}
