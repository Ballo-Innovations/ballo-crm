import Link from "next/link";

import { DateField } from "@/components/shared/date-field";
import { KeptParams } from "@/components/shared/kept-params";
import type { PageParams } from "@/components/shared/page-params";
import { rateLabel } from "@/modules/competitors/service";
import type { WinRatesView } from "@/modules/competitors/types";

/** The params this card's form sets; the page's others are carried through. */
const OWN = ["cfrom", "cto"] as const;

/**
 * Intelligence (E15-07): win rate with and without each competitor, for closed deals whose
 * expected close date falls in the range. A plain GET form keeps the range in the URL, and
 * carries the page's other choices (the calibration dates, the severity filter) through.
 */
export function CompetitorWinRates({
  view,
  params,
}: {
  view: WinRatesView | "error";
  /** The page's search params, so submitting the range keeps the rest of the page. */
  params?: PageParams;
}) {
  return (
    <section
      aria-labelledby="win-rates-h"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      data-win-rates
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="win-rates-h" className="text-[17px] font-semibold">
            Win rate against competitors
          </h2>
          <p className="text-mute text-sm">
            Closed deals with an expected close date in the range, with and without each competitor
            named.{" "}
            <Link href="/pipeline/kit?section=battlecards" className="underline">
              Competitors
            </Link>
          </p>
        </div>
        {view !== "error" && (
          <form method="get" className="flex flex-wrap items-end gap-2 text-[13px] font-semibold">
            <KeptParams params={params} own={OWN} />
            <DateField name="cfrom" label="From" defaultValue={view.fromIso} />
            <DateField name="cto" label="To" defaultValue={view.toIso} />
            <button type="submit" className="bg-ink text-shell h-10 rounded-full px-4">
              Show
            </button>
          </form>
        )}
      </div>
      {view === "error" ? (
        <p className="text-danger text-sm" role="alert">
          The win rates didn&apos;t load. Reload the page to try again.
        </p>
      ) : view.rows.length === 0 ? (
        <p className="text-mute text-sm">
          No competitors listed yet, so there is nothing to compare.
        </p>
      ) : view.closed === 0 ? (
        <p className="text-mute text-sm">No deals closed in this range.</p>
      ) : (
        // Page review: the table fits the narrow column (it lost its last column before), with
        // the counts under each rate rather than beside it.
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Win rate with and without each competitor</caption>
            <thead>
              <tr className="text-mute border-line border-b text-left text-xs">
                <th scope="col" className="py-2 font-semibold">
                  Competitor
                </th>
                <th scope="col" className="py-2 pl-2 text-right font-semibold">
                  With them
                </th>
                <th scope="col" className="py-2 pl-2 text-right font-semibold">
                  Without them
                </th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((r) => (
                <tr
                  key={r.id}
                  className="border-line border-b last:border-b-0"
                  data-win-rate={r.name}
                >
                  <th scope="row" className="py-2 pr-2 text-left font-medium break-words">
                    {r.name}
                  </th>
                  <td className="py-2 pl-2 text-right whitespace-nowrap tabular-nums">
                    <span data-with>{rateLabel(r.with)}</span>
                    <span className="text-mute block text-xs">
                      {r.with.won} of {r.with.closed}
                    </span>
                  </td>
                  <td className="py-2 pl-2 text-right whitespace-nowrap tabular-nums">
                    <span data-without>{rateLabel(r.without)}</span>
                    <span className="text-mute block text-xs">
                      {r.without.won} of {r.without.closed}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
