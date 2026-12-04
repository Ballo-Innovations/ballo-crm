import { formatFor, type Formatter, type OrganisationLocale } from "@/lib/format";
import { CHANGE_LABEL, type SnapshotDiff, type SnapshotsView } from "@/modules/snapshots/types";
import { formatAttainment } from "@/modules/targets/service";

import { TakeSnapshotButton } from "./take-snapshot-button";


/**
 * Forecast, What changed (E17-04): pick two snapshots and see how the open pipeline for the
 * quarter moved from one total to the other, bar by bar, with the deals behind each bar; and
 * last quarter's forecast accuracy once it has closed.
 */
export function SnapshotsSection({
  view,
  keep = {},
  locale,
}: {
  view: SnapshotsView;
  /** Other choices on the page, carried through when the comparison changes. */
  keep?: Record<string, string | null>;
  /** The organisation's currency and time zone (E12-16). */
  locale: OrganisationLocale;
}) {
  const fmt = formatFor(locale);
  const money = fmt.moneyCompact;
  const { snapshots, diff, accuracy } = view;
  return (
    <section
      aria-labelledby="changed-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]"
      data-snapshots
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="changed-h" className="text-lg font-semibold">
            What changed
          </h2>
          <p className="text-mute max-w-[70ch] text-sm">
            A snapshot of the forecast is taken every Monday. Compare two to see how the open
            pipeline closing in {view.periodLabel} moved, and which deals moved it.
          </p>
        </div>
        {view.canTake && <TakeSnapshotButton />}
      </div>

      <p className="bg-soft rounded-2xl px-4 py-3 text-sm" data-accuracy={accuracy.status}>
        {accuracy.status === "NO_SNAPSHOT" ? (
          <>
            <span className="font-semibold">Forecast accuracy, {accuracy.periodLabel}:</span> no
            snapshot was taken at the start of that quarter, so there is no figure for it.
          </>
        ) : (
          <>
            <span className="font-semibold">Forecast accuracy, {accuracy.periodLabel}:</span>{" "}
            <span data-accuracy-figure>{formatAttainment(accuracy.accuracy)}</span>.{" "}
            {money(accuracy.closed)} closed against a commit forecast of {money(accuracy.commit)}{" "}
            taken {fmt.date(accuracy.takenAt)}.
          </>
        )}
      </p>

      {snapshots.length < 2 ? (
        <p className="text-mute text-sm" data-snapshots-empty>
          {snapshots.length === 0
            ? "No snapshots yet. The first is taken on Monday, or take one now."
            : "One snapshot so far. The comparison starts with the second."}
        </p>
      ) : (
        <>
          <form
            method="get"
            aria-label="Compare snapshots"
            className="flex flex-wrap items-end gap-2"
          >
            {Object.entries(keep).map(([k, v]) =>
              v ? <input key={k} type="hidden" name={k} value={v} /> : null,
            )}
            {(["from", "to"] as const).map((k) => (
              <label key={k} className="flex flex-col gap-1 text-[13px] font-semibold">
                {k === "from" ? "From" : "To"}
                <select
                  name={`s${k}`}
                  defaultValue={(k === "from" ? view.fromId : view.toId) ?? undefined}
                  className="bg-soft h-10 rounded-full px-3 text-sm font-normal"
                >
                  {snapshots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button
              type="submit"
              className="bg-ink text-shell h-10 rounded-full px-4 text-sm font-semibold"
            >
              Compare
            </button>
          </form>
          {diff ? (
            <Waterfall diff={diff} fmt={fmt} />
          ) : (
            <p className="text-mute text-sm">Pick two different snapshots, the older one first.</p>
          )}
        </>
      )}
    </section>
  );
}

function Waterfall({ diff, fmt }: { diff: SnapshotDiff; fmt: Formatter }) {
  const money = fmt.moneyCompact;
  const signed = (n: number) => (n > 0 ? `+${money(n)}` : money(n));
  const bars = diff.bars.filter((b) => b.deals.length > 0);
  // Running totals: each bar starts where the one before ended.
  let running = diff.from;
  const steps = bars.map((b) => {
    const start = running;
    running += b.total;
    return { ...b, start, end: running };
  });
  const top = Math.max(diff.from, diff.to, ...steps.map((s) => Math.max(s.start, s.end)), 1);
  const pct = (n: number) => `${(Math.max(0, n) / top) * 100}%`;
  return (
    <div className="flex flex-col gap-3" data-waterfall>
      <ol
        aria-label="Pipeline change, from the older snapshot to the newer"
        className="flex flex-col gap-1.5"
      >
        <Bar label="Before" amount={money(diff.from)} left="0%" width={pct(diff.from)} solid />
        {steps.map((s) => (
          <li key={s.kind} data-bar={s.kind} data-bar-total={s.total}>
            <details className="group">
              <summary className="grid cursor-pointer grid-cols-[7.5rem_1fr_5rem] items-center gap-2 text-sm">
                <span className="font-semibold">
                  {CHANGE_LABEL[s.kind]}{" "}
                  <span className="text-mute font-normal">({s.deals.length})</span>
                </span>
                <span className="bg-soft relative h-5 rounded-full">
                  <span
                    className={`absolute top-0 h-5 rounded-full ${s.total >= 0 ? "bg-ink" : "border-ink border-2 bg-white"}`}
                    style={{ left: pct(Math.min(s.start, s.end)), width: pct(Math.abs(s.total)) }}
                  />
                </span>
                <span className="text-right tabular-nums">{signed(s.total)}</span>
              </summary>
              <ul
                className="mt-1.5 mb-2 ml-2 flex flex-col gap-1"
                aria-label={`${CHANGE_LABEL[s.kind]} deals`}
              >
                {s.deals.map((d) => (
                  <li
                    key={d.opportunityId}
                    className="bg-soft flex flex-wrap justify-between gap-2 rounded-xl px-3 py-1.5 text-xs"
                    data-changed-deal={d.name}
                  >
                    <a
                      href={`/pipeline?open=${d.opportunityId}`}
                      className="font-semibold underline"
                    >
                      {d.name}
                    </a>
                    <span className="text-mute">
                      {d.fromCloseDate &&
                      d.toCloseDate &&
                      d.fromCloseDate.getTime() !== d.toCloseDate.getTime()
                        ? `close ${fmt.day(d.fromCloseDate)} to ${fmt.day(d.toCloseDate)} · `
                        : ""}
                      {signed(d.delta)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
        <Bar label="After" amount={money(diff.to)} left="0%" width={pct(diff.to)} solid />
      </ol>
      {diff.moved.length > 0 && (
        <p className="text-mute text-xs" data-moved>
          Moved stage while open: {diff.moved.map((d) => d.name).join(", ")}.
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-sm font-semibold">View as table</summary>
        <table className="mt-2 w-full text-sm" data-waterfall-table>
          <thead>
            <tr className="text-mute text-left text-xs">
              <th scope="col" className="py-1 font-medium">
                Change
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Deals
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Value
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="py-1 text-left font-normal">
                Before
              </th>
              <td />
              <td className="py-1 text-right tabular-nums">{money(diff.from)}</td>
            </tr>
            {steps.map((s) => (
              <tr key={s.kind}>
                <th scope="row" className="py-1 text-left font-normal">
                  {CHANGE_LABEL[s.kind]}
                </th>
                <td className="py-1 text-right tabular-nums">{s.deals.length}</td>
                <td className="py-1 text-right tabular-nums">{signed(s.total)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <th scope="row" className="py-1 text-left">
                After
              </th>
              <td />
              <td className="py-1 text-right tabular-nums">{money(diff.to)}</td>
            </tr>
          </tbody>
        </table>
      </details>
    </div>
  );
}

function Bar(props: {
  label: string;
  amount: string;
  left: string;
  width: string;
  solid?: boolean;
}) {
  return (
    <li
      className="grid grid-cols-[7.5rem_1fr_5rem] items-center gap-2 text-sm"
      data-bar={props.label}
    >
      <span className="font-semibold">{props.label}</span>
      <span className="bg-soft relative h-5 rounded-full">
        <span
          className="bg-mute absolute top-0 h-5 rounded-full"
          style={{ left: props.left, width: props.width }}
        />
      </span>
      <span className="text-right font-semibold tabular-nums">{props.amount}</span>
    </li>
  );
}
