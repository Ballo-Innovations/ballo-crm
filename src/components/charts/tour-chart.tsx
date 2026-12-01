import { formatRate } from "@/modules/dashboards/service";
import type { TourWinRates, WinRate } from "@/modules/dashboards/types";

/**
 * Win rate with a data-centre tour against without (E6-04): two pill bars on the same 0 to
 * 100% track, each labelled with its rate and the deals behind it, and one sentence on what
 * it means. Hovering a bar gives the exact counts.
 */
export function TourChart({ tour }: { tour: TourWinRates }) {
  if (tour.withTour.rate === null && tour.withoutTour.rate === null) {
    return <p className="text-mute py-6 text-center text-sm">No deals have closed yet.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Win rate by tour attendance" className="flex flex-col gap-3">
        <Bar label="Toured the data centre" rate={tour.withTour} testId="tour-with" solid />
        <Bar label="No tour" rate={tour.withoutTour} testId="tour-without" />
      </ul>
      <p
        data-testid="tour-meaning"
        className="bg-soft rounded-2xl px-3.5 py-2.5 text-[13px] leading-snug"
      >
        {tour.multiple !== null && tour.multiple > 1
          ? `What this means: accounts that toured the data centre win ${tour.multiple} times as often. A tour is worth offering before a proposal.`
          : tour.withTour.rate !== null &&
              tour.withoutTour.rate !== null &&
              tour.withTour.rate > tour.withoutTour.rate
            ? "What this means: accounts that toured the data centre win more often. A tour is worth offering before a proposal."
            : "What this means: so far a tour has not gone with a higher win rate. More closed deals will make this clearer."}
      </p>
    </div>
  );
}

function Bar({
  label,
  rate,
  testId,
  solid,
}: {
  label: string;
  rate: WinRate;
  testId: string;
  solid?: boolean;
}) {
  const closed = rate.won + rate.lost;
  const pct = rate.rate === null ? 0 : Math.round(rate.rate * 100);
  return (
    <li
      data-testid={testId}
      title={`${label}: ${rate.won} won and ${rate.lost} lost of ${closed} closed deals`}
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="text-mute text-xs">
          {rate.won} won of {closed} closed
        </span>
      </div>
      <div className="bg-soft relative h-[34px] rounded-full">
        <div
          className={
            solid
              ? "bg-ink absolute inset-y-0 left-0 rounded-full"
              : "bg-chart-2 absolute inset-y-0 left-0 rounded-full"
          }
          style={{ width: `${Math.max(pct, rate.rate === null ? 0 : 6)}%` }}
        />
        <span
          className={`absolute inset-y-0 flex items-center px-3 text-sm font-bold tabular-nums ${pct >= 20 ? "text-shell left-0" : "right-0"}`}
        >
          {formatRate(rate.rate)}
        </span>
      </div>
    </li>
  );
}
