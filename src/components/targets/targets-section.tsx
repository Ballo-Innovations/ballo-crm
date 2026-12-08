"use client";

import { useState, useTransition } from "react";
import { Target as TargetIcon } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import type { Formatter } from "@/lib/format";
import { setTargetAction } from "@/modules/targets/actions";
import { formatAttainment, formatCoverage } from "@/modules/targets/service";
import { TARGET_STATUS_LABEL, type TargetFigures, type TargetsView } from "@/modules/targets/types";

/** Compact money in the organisation's currency (E12-16), or "-" when there is none. */
const money = (fmt: Formatter, n: number | null) => (n === null ? "-" : fmt.valueCompact(n));
const cell = "px-3 py-2.5 text-right tabular-nums";

/**
 * Forecast, Targets (E17-03): per rep and in total, the target for the chosen month or quarter,
 * closed, commit, best case, the gap and pipeline coverage, and whether each is on track.
 * Managers and admins set a target inline; a rep sees their own row.
 */
export function TargetsSection({
  view,
  keep = {},
}: {
  view: TargetsView;
  /** Other choices on the page, carried through when the period changes. */
  keep?: Record<string, string | null>;
}) {
  const { period, rows, total, canSet } = view;
  const solo = !canSet && rows.length <= 1;
  return (
    <section
      aria-labelledby="targets-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
      data-targets
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="targets-h" className="text-lg font-semibold">
            {solo ? "Your target" : "Targets"}
          </h2>
          <p className="text-mute max-w-[70ch] text-sm">
            Deals closing in {period.label}. On track means closed plus likely reaches the target;
            at risk means only the whole weighted pipeline would. Coverage is weighted pipeline over
            what is left to close.
          </p>
        </div>
        <form method="get" className="flex items-center gap-2" aria-label="Target period">
          {Object.entries(keep).map(([k, v]) =>
            v ? <input key={k} type="hidden" name={k} value={v} /> : null,
          )}
          <label className="text-[13px] font-semibold" htmlFor="tp">
            Period
          </label>
          <select
            id="tp"
            name="tp"
            defaultValue={period.key}
            className="bg-soft h-10 rounded-full px-3 text-sm"
          >
            {view.periods.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
          <AppButton type="submit" size="sm" variant="secondary">
            Show
          </AppButton>
        </form>
      </div>

      {rows.length === 0 ? (
        <p className="bg-soft rounded-2xl px-4 py-6 text-center text-sm" data-targets-empty>
          Nobody sells here yet, so there are no targets to show.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table
            aria-label={`Targets for ${period.label}`}
            className="w-full min-w-[760px] border-separate border-spacing-y-1.5 text-sm"
          >
            <thead>
              <tr className="text-mute text-left text-xs">
                <th scope="col" className="px-3 py-1 font-medium">
                  Rep
                </th>
                {["Target", "Closed", "Attained", "Likely", "Possible", "Gap", "Coverage"].map(
                  (h) => (
                    <th key={h} scope="col" className="px-3 py-1 text-right font-medium">
                      {h}
                    </th>
                  ),
                )}
                <th scope="col" className="px-3 py-1 font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Row
                  key={r.userId}
                  id={r.userId}
                  who={{ userId: r.userId }}
                  name={r.name}
                  row={r}
                  periodKey={period.key}
                  canSet={canSet}
                />
              ))}
              {rows.length > 1 && (
                <tr className="font-semibold" data-target-total>
                  <th scope="row" className="px-3 py-2.5 text-left">
                    Total
                  </th>
                  <Figures f={total} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {view.teams.length > 0 && (
        <div className="overflow-x-auto" data-team-targets>
          <table
            aria-label={`Team targets for ${period.label}`}
            className="w-full min-w-[760px] border-separate border-spacing-y-1.5 text-sm"
          >
            <thead>
              <tr className="text-mute text-left text-xs">
                <th scope="col" className="px-3 py-1 font-medium">
                  Team
                </th>
                {["Target", "Closed", "Attained", "Likely", "Possible", "Gap", "Coverage"].map(
                  (h) => (
                    <th key={h} scope="col" className="px-3 py-1 text-right font-medium">
                      {h}
                    </th>
                  ),
                )}
                <th scope="col" className="px-3 py-1 font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {view.teams.map((t) => (
                <Row
                  key={t.teamId}
                  id={t.teamId}
                  who={{ teamId: t.teamId }}
                  name={t.name}
                  indent={t.depth}
                  note={`${t.people} ${t.people === 1 ? "person" : "people"}`}
                  row={t}
                  periodKey={period.key}
                  canSet={canSet}
                />
              ))}
            </tbody>
          </table>
          <p className="text-mute px-3 text-xs">
            A team counts its own people and those of the teams inside it.
          </p>
        </div>
      )}
    </section>
  );
}

function Figures({ f }: { f: TargetFigures }) {
  const fmt = useFormat();
  return (
    <>
      <td className={cell} data-col="target">
        {f.target === null ? (
          <span className="text-mute">No target set</span>
        ) : (
          money(fmt, f.target)
        )}
      </td>
      <td className={`${cell} font-bold`} data-col="closed">
        {money(fmt, f.closed)}
      </td>
      <td className={cell} data-col="attainment">
        {formatAttainment(f.attainment)}
      </td>
      <td className={cell} data-col="commit">
        {money(fmt, f.commit)}
      </td>
      <td className={cell} data-col="best">
        {money(fmt, f.best)}
      </td>
      <td className={cell} data-col="gap">
        {money(fmt, f.gap)}
      </td>
      <td className={cell} data-col="coverage">
        {formatCoverage(f.coverage)}
      </td>
      <td className="px-3 py-2.5" data-col="status">
        <Pill strong={f.status === "BEHIND" || f.status === "AT_RISK"}>
          {TARGET_STATUS_LABEL[f.status]}
        </Pill>
      </td>
    </>
  );
}

function Row({
  id,
  who,
  name,
  indent = 0,
  note,
  row,
  periodKey,
  canSet,
}: {
  id: string;
  /** What the target is for: a rep or (E18-02) a team. */
  who: { userId: string } | { teamId: string };
  name: string;
  indent?: number;
  note?: string;
  row: TargetFigures;
  periodKey: string;
  canSet: boolean;
}) {
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  return (
    <>
      <tr className="bg-soft" data-target-row={name} data-target-status={row.status}>
        <th
          scope="row"
          className="rounded-l-2xl px-3 py-2.5 text-left font-semibold"
          style={indent ? { paddingLeft: 12 + indent * 20 } : undefined}
        >
          <span className="flex items-center gap-2">
            {name}
            {note && <span className="text-mute text-xs font-normal">{note}</span>}
            {canSet && !editing && (
              <button
                type="button"
                className="text-mute text-xs font-normal underline"
                onClick={() => setEditing(true)}
                aria-label={`Set target for ${name}`}
              >
                {row.target === null ? "Set" : "Change"}
              </button>
            )}
          </span>
        </th>
        <Figures f={row} />
      </tr>
      {editing && (
        <tr>
          <td colSpan={9} className="px-1 pb-2">
            <form
              aria-label={`Target for ${name}`}
              className="bg-soft flex flex-wrap items-end gap-2 rounded-2xl p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const amount = String(new FormData(e.currentTarget).get("amount") ?? "");
                start(async () => {
                  const res = await setTargetAction({
                    ...who,
                    period: periodKey,
                    amount,
                  }).catch(() => null);
                  if (!res?.ok) {
                    const msg = res?.error.fields?.amount ?? res?.error.message;
                    setError(msg ?? "The target wasn't saved. Try again.");
                    return;
                  }
                  notify.success(amount.trim() ? "Target saved" : "Target cleared");
                  setEditing(false);
                  setError(null);
                });
              }}
            >
              <label className="flex flex-col gap-1 text-[13px] font-semibold">
                {fmt.counts ? `Target (${fmt.unit?.many.toLowerCase()})` : `Target (${fmt.symbol})`}
                <input
                  name="amount"
                  inputMode="decimal"
                  autoFocus
                  defaultValue={row.target === null ? "" : String(fmt.valueMajor(row.target))}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `t-err-${id}` : undefined}
                  className="bg-card h-10 w-48 rounded-full px-3 text-sm font-normal"
                />
              </label>
              <AppButton type="submit" size="sm" icon={TargetIcon} loading={saving}>
                Save target
              </AppButton>
              <AppButton
                type="button"
                size="sm"
                variant="secondary"
                disabled={saving}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                Cancel
              </AppButton>
              <span className="text-mute basis-full text-xs">
                Leave it blank to clear the target.
              </span>
              {error && (
                <span id={`t-err-${id}`} role="alert" className="text-danger basis-full text-xs">
                  {error}
                </span>
              )}
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
