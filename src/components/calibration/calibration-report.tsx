import { DateField } from "@/components/shared/date-field";
import { KeptParams } from "@/components/shared/kept-params";
import type { PageParams } from "@/components/shared/page-params";
import { pct, type CalibrationRow } from "@/modules/calibration/service";
import type { CalibrationView } from "@/modules/calibration/types";

/** The params this card's form sets; the page's others are carried through. */
const OWN = ["calfrom", "calto"] as const;

/**
 * Score calibration (E16-07), on Intelligence for managers and admins: did the grades and
 * scores match what was won and lost? It only shows the evidence; a change to the weights is a
 * change to the scoring spec, made by PR. Its range form carries the page's other choices (the
 * win-rate dates, the severity filter) through.
 */
export function CalibrationReport({
  view,
  params,
}: {
  view: CalibrationView | "error";
  /** The page's search params, so submitting the range keeps the rest of the page. */
  params?: PageParams;
}) {
  return (
    <section
      aria-labelledby="calibration-h"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
      data-calibration
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="calibration-h" className="text-[17px] font-semibold">
            Score calibration
          </h2>
          <p className="text-mute max-w-[62ch] text-sm">
            For closed deals with an expected close date in the range: how often each grade and
            score band was won, beside the win chance the score implied. It suggests nothing and
            changes no weight; it is the evidence for a change to the scoring spec.
          </p>
        </div>
        {view !== "error" && (
          <form method="get" className="flex flex-wrap items-end gap-2 text-[13px] font-semibold">
            <KeptParams params={params} own={OWN} />
            <DateField name="calfrom" label="From" defaultValue={view.fromIso} />
            <DateField name="calto" label="To" defaultValue={view.toIso} />
            <button type="submit" className="bg-ink text-shell h-10 rounded-full px-4">
              Show
            </button>
          </form>
        )}
      </div>
      {view === "error" ? (
        <p className="text-danger text-sm" role="alert">
          The calibration report didn&apos;t load. Reload the page to try again.
        </p>
      ) : view.closed === 0 ? (
        <p className="text-mute text-sm" data-calibration-empty>
          No scored deals closed in this range.
        </p>
      ) : (
        <>
          <p className="text-sm" data-calibration-count>
            {view.closed} closed {view.closed === 1 ? "deal" : "deals"}
            {view.unscored ? `, ${view.unscored} without a stored score left out` : ""}. A row with
            fewer than 20 is too few to judge.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Table caption="By grade at close" first="Grade" rows={view.grades} attr="grade" />
            <Table caption="By score at close" first="Score" rows={view.bands} attr="band" />
          </div>
          <FactorTable view={view} />
        </>
      )}
    </section>
  );
}

function Cells({ r }: { r: CalibrationRow }) {
  return (
    <>
      <td className="py-2 text-right tabular-nums">{r.closed}</td>
      {r.tooFew ? (
        <td colSpan={2} className="text-mute py-2 text-right text-xs" data-too-few>
          {r.closed === 0 ? "None closed" : "Too few to judge"}
        </td>
      ) : (
        <>
          <td className="py-2 text-right tabular-nums" data-win-rate>
            {pct(r.winRate)}
          </td>
          <td className="text-mute py-2 text-right tabular-nums" data-implied>
            {pct(r.implied)}
          </td>
        </>
      )}
    </>
  );
}

function Table({
  caption,
  first,
  rows,
  attr,
}: {
  caption: string;
  first: string;
  rows: CalibrationRow[];
  attr: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[320px] text-sm">
        <caption className="pb-1 text-left text-[15px] font-semibold">{caption}</caption>
        <thead>
          <tr className="text-mute border-line border-b text-left text-xs">
            <th scope="col" className="py-2 font-semibold">
              {first}
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              Closed
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              Won
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              Score implied
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.label}
              className="border-line border-b last:border-b-0"
              {...{ [`data-${attr}`]: r.label }}
            >
              <th scope="row" className="py-2 text-left font-medium">
                {r.label}
              </th>
              <Cells r={r} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FactorTable({ view }: { view: CalibrationView }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-sm">
        <caption className="pb-1 text-left text-[15px] font-semibold">
          Win rate with and without each factor on the deal&apos;s record
        </caption>
        <thead>
          <tr className="text-mute border-line border-b text-left text-xs">
            <th scope="col" className="py-2 font-semibold">
              Factor
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              With
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              Without
            </th>
          </tr>
        </thead>
        <tbody>
          {view.factors.map((f) => (
            <tr key={f.key} className="border-line border-b last:border-b-0" data-factor={f.key}>
              <th scope="row" className="py-2 text-left font-medium">
                {f.label}
              </th>
              {[f.with, f.without].map((r, i) => (
                <td key={i} className="py-2 text-right tabular-nums">
                  {r.tooFew ? (
                    <span className="text-mute text-xs">
                      {r.closed === 0 ? "None" : `Too few (${r.closed})`}
                    </span>
                  ) : (
                    <>
                      {pct(r.winRate)}{" "}
                      <span className="text-mute text-xs">
                        ({r.won} of {r.closed})
                      </span>
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
