import Link from "next/link";

import { SectorName } from "@/components/sectors/sectors-provider";
import type { Formatter } from "@/lib/format";
import { rateLabel } from "@/modules/competitors/service";
import type { HeadToHeadView } from "@/modules/competitors/types";

/**
 * Insights tab (design E): our record against the competitor met most often in the win-rate
 * range. Win rate by sector shows only when it was met in more than one sector, and the loss
 * reason only when one was recorded. Dates read "15 Dec 2025" (page review).
 */
export function HeadToHeadCard({
  view,
  fmt,
}: {
  view: HeadToHeadView | null | "error";
  fmt: Formatter;
}) {
  return (
    <section
      id="head-to-head"
      aria-labelledby="h2h-h"
      data-testid="head-to-head"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="h2h-h" className="text-[17px] font-semibold">
          Head to head
        </h2>
        {view && view !== "error" && (
          <p className="text-mute text-[13px]">
            {view.name}, {fmt.day(view.fromIso)} to {fmt.day(view.toIso)}
          </p>
        )}
      </div>
      {view === "error" ? (
        <p className="text-danger text-sm" role="alert">
          The head to head didn&apos;t load. Reload the page to try again.
        </p>
      ) : view === null ? (
        <p className="text-mute text-sm">
          No closed deal in the range named a competitor. Name competitors on deals and this shows
          how you do against the one you meet most.{" "}
          <Link href="/pipeline/kit?section=battlecards" className="text-ink underline">
            Competitors
          </Link>
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-soft rounded-[18px] p-4">
              <p className="text-mute text-xs font-semibold tracking-[0.06em] uppercase">Met in</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {view.met.closed} {view.met.closed === 1 ? "deal" : "deals"}
              </p>
            </div>
            <div className="bg-soft rounded-[18px] p-4">
              <p className="text-mute text-xs font-semibold tracking-[0.06em] uppercase">We won</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{rateLabel(view.met)}</p>
              <p className="text-mute text-xs">
                {view.met.won} of {view.met.closed}
              </p>
            </div>
          </div>
          {(view.bySector.length > 1 || view.topLossReason) && (
            <dl className="divide-line flex flex-col divide-y text-sm">
              {view.bySector.length > 1 &&
                view.bySector.map((s) => (
                  <div key={s.sector} className="flex items-center justify-between gap-3 py-2.5">
                    <dt>
                      Win rate in <SectorName sector={s.sector} />
                    </dt>
                    <dd className="font-semibold tabular-nums">
                      {rateLabel(s)}{" "}
                      <span className="text-mute font-normal">
                        ({s.won} of {s.closed})
                      </span>
                    </dd>
                  </div>
                ))}
              {view.topLossReason && (
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt>Most common loss reason</dt>
                  <dd className="font-semibold">
                    {view.topLossReason.reason}{" "}
                    <span className="text-mute font-normal">
                      ({view.topLossReason.count}{" "}
                      {view.topLossReason.count === 1 ? "deal" : "deals"})
                    </span>
                  </dd>
                </div>
              )}
            </dl>
          )}
          <Link
            href={`/pipeline/kit?section=battlecards&open=bc:${encodeURIComponent(view.id)}`}
            className="bg-soft hover:bg-line w-fit rounded-full px-3.5 py-2 text-[13px] font-semibold"
          >
            Open the battlecard
          </Link>
        </>
      )}
    </section>
  );
}
