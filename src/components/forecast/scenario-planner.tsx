"use client";

import { useEffect, useMemo, useState } from "react";

import { BriefingCard } from "@/components/dashboards/briefing-card";
import { useFormat } from "@/components/shared/organisation-locale";
import { Term } from "@/components/shared/term";
import { cn } from "@/lib/utils";
import type { ScenarioData } from "@/modules/forecast-scenarios/queries";
import {
  GRADES,
  MAX_SLIP_WEEKS,
  PLAN_LABEL,
  presetAssumptions,
  projectScenario,
  scenarioSentence,
  type Assumptions,
  type DealMode,
  type Plan,
  type PresetKey,
  type Rates,
} from "@/modules/forecast-scenarios/service";
import { GRADE_NAME } from "@/modules/calibration/service";

const PLANS: Plan[] = ["CAUTIOUS", "EXPECTED", "STRETCH", "CUSTOM"];
const MODES: { mode: DealMode; label: string }[] = [
  { mode: "count", label: "Count it" },
  { mode: "chance", label: "Leave to chance" },
  { mode: "exclude", label: "Exclude" },
];
const MAX_SAVED = 6;

type Saved = {
  name: string;
  projected: number;
  gap: number | null;
  over: number | null;
  notes: string[];
};

const weeks = (n: number) => (n ? `${n} week${n > 1 ? "s" : ""}` : "no slip");
/** Where a value sits on a 16px-thumb range input, so the history tick lines up with the thumb. */
const thumbAt = (pct: number) => `calc(${pct}% + ${(8 - pct * 0.16).toFixed(1)}px)`;

/**
 * Forecast C2: the scenario planner for the current quarter. Presets, win rate per grade (the
 * grey tick is the starting rate: history, or the grade's default), slip, and Count it / Leave
 * to chance / Exclude per deal; everything recalculates live, Brutus's sentence included. Saved
 * scenarios live in this browser, per user and quarter.
 */
export function ScenarioPlanner({ data, userId }: { data: ScenarioData; userId: string }) {
  const fmt = useFormat();
  const money = fmt.moneyCompact;
  const history = useMemo(() => {
    const r = {} as Rates;
    for (const g of GRADES) r[g] = data.base[g].rate;
    return r;
  }, [data.base]);
  const anyHistory = GRADES.some((g) => data.base[g].fromHistory);

  const [plan, setPlan] = useState<Plan>("EXPECTED");
  const [assumptions, setAssumptions] = useState<Assumptions>(() =>
    presetAssumptions("EXPECTED", history),
  );
  const [modes, setModes] = useState<Record<string, DealMode>>({});
  const [saved, setSaved] = useState<Saved[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const storeKey = `ballocrm.forecast.scenarios.${userId}.${data.quarter.key}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storeKey);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) setSaved(parsed as Saved[]);
    } catch {
      setSaved([]);
    }
  }, [storeKey]);

  const keep = (next: Saved[]) => {
    setSaved(next);
    try {
      window.localStorage.setItem(storeKey, JSON.stringify(next));
    } catch {
      // Private mode or a full store: the scenarios still work for this visit.
    }
  };

  const applyPreset = (p: PresetKey) => {
    setPlan(p);
    setAssumptions(presetAssumptions(p, history));
    setModes({});
  };

  const r = useMemo(
    () =>
      projectScenario({
        quarterStart: data.quarter.start,
        quarterEnd: data.quarter.end,
        target: data.target,
        won: data.won,
        deals: data.deals,
        assumptions,
        modes,
      }),
    [data, assumptions, modes],
  );
  const planName = PLAN_LABEL[plan];
  const headline = scenarioSentence(
    {
      preset: planName,
      projected: r.projected,
      gap: r.gap,
      over: r.over,
      unreachable: r.unreachable,
      closers: r.closers.map((c) => c.account),
    },
    money,
  );
  const quarterDeals = r.rows.filter(
    (row) => row.originalCloseAt >= data.quarter.start && row.originalCloseAt < data.quarter.end,
  );
  const pct = r.attainment === null ? null : Math.round(r.attainment * 100);

  const notes = (): string[] => {
    const counted = Object.values(modes).filter((m) => m === "count").length;
    const excluded = Object.values(modes).filter((m) => m === "exclude").length;
    const out = [
      `Win rates P/G/S/B: ${GRADES.map((g) => assumptions.rates[g]).join("/")}%`,
      assumptions.slipWeeks ? `Deals slip ${weeks(assumptions.slipWeeks)}` : "No slip",
    ];
    if (counted || excluded) out.push(`${counted} counted, ${excluded} excluded`);
    return out;
  };
  const save = () => {
    const next = [
      ...saved,
      {
        name: `${planName} ${saved.length + 1}`,
        projected: r.projected,
        gap: r.gap,
        over: r.over,
        notes: notes(),
      },
    ].slice(-MAX_SAVED);
    keep(next);
    setPicked([]);
  };

  const setRate = (g: (typeof GRADES)[number], v: number) => {
    setPlan("CUSTOM");
    setAssumptions((a) => ({ ...a, rates: { ...a.rates, [g]: v } }));
  };

  const chartMax = Math.max(1, (r.monthTarget ?? 0) * 1.4, ...r.months.map((m) => m.value));

  return (
    <div className="flex flex-col gap-4" data-testid="scenario-planner">
      <BriefingCard
        headline={headline}
        detail={`${r.inQuarter} of ${quarterDeals.length} open deals close in ${data.quarter.label}${
          assumptions.slipWeeks ? ` after a ${weeks(assumptions.slipWeeks)} slip` : ""
        }. Likely ${money(r.likely)}; ${money(r.possible)} if every deal closes.${
          data.scope === "own" ? " Your own deals and target." : ""
        }`}
        ring={
          pct === null
            ? undefined
            : {
                value: Math.min(1, pct / 100),
                label: `${pct}%`,
                caption: "of target",
                aria: `${pct}% of the ${data.quarter.label} target on this plan`,
              }
        }
        question={`Why does the ${planName} plan land where it does for ${data.quarter.label}, and which deals should we push?`}
        next={{ label: "Deals in the plan", href: "#plan-deals" }}
      />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-mute">Saved:</span>
        {saved.length ? (
          saved.map((s, k) => (
            <button
              key={`${s.name}-${k}`}
              type="button"
              aria-pressed={picked.includes(k)}
              onClick={() =>
                setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k].slice(-2)))
              }
              className="border-line aria-pressed:bg-ink aria-pressed:text-shell inline-flex h-9 items-center rounded-full border px-3 text-xs font-semibold"
            >
              {s.name} · {money(s.projected)}
            </button>
          ))
        ) : (
          <span className="text-mute">none yet. Save two to compare them.</span>
        )}
        <button
          type="button"
          onClick={save}
          className="bg-ink text-shell inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold hover:opacity-90"
        >
          Save scenario
        </button>
        {saved.length > 0 && (
          <button
            type="button"
            onClick={() => {
              keep([]);
              setPicked([]);
            }}
            className="text-mute hover:text-ink h-9 px-2 text-xs font-semibold underline-offset-2 hover:underline"
          >
            Clear saved
          </button>
        )}
        {plan !== "EXPECTED" && (
          <button
            type="button"
            onClick={() => applyPreset("EXPECTED")}
            className="border-line inline-flex h-9 items-center rounded-full border px-4 text-xs font-semibold"
          >
            Reset to Expected
          </button>
        )}
      </div>
      {picked.length === 2 ? (
        <div className="grid gap-3 md:grid-cols-2" aria-label="Saved scenarios compared">
          {picked.map((k) => {
            const s = saved[k];
            if (!s) return null;
            return (
              <div key={k} className="bg-card rounded-card p-4 md:p-5">
                <h3 className="font-semibold">{s.name}</h3>
                <Mini label="Projected" value={money(s.projected)} />
                {s.gap !== null && (
                  <Mini
                    label={s.gap > 0 ? "Short by" : "Over by"}
                    value={money(s.gap > 0 ? s.gap : (s.over ?? 0))}
                    danger={s.gap > 0}
                  />
                )}
                <ul className="text-mute mt-2 list-disc pl-5 text-xs">
                  {s.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      ) : (
        saved.length > 1 && (
          <p className="text-mute text-xs">Pick two saved scenarios to compare them.</p>
        )
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section aria-labelledby="assume-h" className="bg-card rounded-card p-4 md:p-[26px]">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="assume-h" className="text-lg font-semibold">
              Assumptions
            </h2>
            <span className="text-mute text-xs">{data.quarter.label}</span>
          </div>
          <div
            role="group"
            aria-label="Scenario"
            className="bg-soft mt-3 grid w-full grid-cols-4 gap-1 rounded-full p-1 sm:inline-grid sm:w-auto"
          >
            {PLANS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={plan === p}
                onClick={() => (p === "CUSTOM" ? setPlan("CUSTOM") : applyPreset(p))}
                className="aria-pressed:bg-ink aria-pressed:text-shell h-9 rounded-full px-2 text-sm font-medium sm:px-3.5"
              >
                {PLAN_LABEL[p]}
              </button>
            ))}
          </div>
          <p className="text-mute mt-2 text-xs">
            Win rate for each grade.{" "}
            {anyHistory
              ? "The grey tick is what you actually won over the last 12 months."
              : "The grey tick is the grade's usual rate: there are not yet enough closed deals to use your own history."}
          </p>
          <div className="mt-3 flex flex-col gap-4">
            {GRADES.map((g) => {
              const base = data.base[g];
              const id = `rate-${g}`;
              return (
                <div key={g}>
                  <div className="flex items-baseline justify-between text-sm">
                    <label htmlFor={id} className="font-semibold">
                      {GRADE_NAME[g]}
                    </label>
                    <span>
                      <b className="tabular-nums">{assumptions.rates[g]}%</b> win rate
                    </span>
                  </div>
                  <div className="relative pb-5">
                    <input
                      id={id}
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={assumptions.rates[g]}
                      onChange={(e) => setRate(g, Number(e.target.value))}
                      aria-valuetext={`${assumptions.rates[g]}% win rate`}
                      className="accent-ink h-6 w-full cursor-pointer"
                    />
                    <span
                      aria-hidden
                      className="bg-mute absolute top-1 h-4 w-0.5 -translate-x-1/2 rounded"
                      style={{ left: thumbAt(base.rate) }}
                    />
                    <span
                      className="text-mute absolute top-6 -translate-x-1/2 text-xs whitespace-nowrap"
                      style={{ left: thumbAt(base.rate) }}
                    >
                      {base.fromHistory ? "history" : "usual"} {base.rate}%
                    </span>
                  </div>
                </div>
              );
            })}
            <div>
              <div className="flex items-baseline justify-between text-sm">
                <label htmlFor="slip" className="font-semibold">
                  Deals slip by
                </label>
                <b>{weeks(assumptions.slipWeeks)}</b>
              </div>
              <input
                id="slip"
                type="range"
                min={0}
                max={MAX_SLIP_WEEKS}
                step={1}
                value={assumptions.slipWeeks}
                onChange={(e) => {
                  setPlan("CUSTOM");
                  setAssumptions((a) => ({ ...a, slipWeeks: Number(e.target.value) }));
                }}
                aria-valuetext={weeks(assumptions.slipWeeks)}
                className="accent-ink h-6 w-full cursor-pointer"
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="outcome-h" className="bg-card rounded-card p-4 md:p-[26px]">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="outcome-h" className="text-lg font-semibold">
              {data.quarter.label} outcome
            </h2>
            <span className="text-mute text-xs">live</span>
          </div>
          <div className="mt-2" aria-live="polite">
            <Mini label="Projected" value={money(r.projected)} />
            {r.won > 0 && <Mini label="Already won" value={money(r.won)} />}
            <Mini label="Target" value={data.target === null ? "Not set" : money(data.target)} />
            {r.gap !== null && (
              <Mini
                label={r.gap > 0 ? "Short by" : "Over by"}
                value={money(r.gap > 0 ? r.gap : (r.over ?? 0))}
                danger={r.gap > 0}
              />
            )}
            <Mini label={<Term k="commit">Likely</Term>} value={money(r.likely)} />
            <Mini label="If all close" value={money(r.possible)} />
          </div>
          <p className="text-mute mt-1 text-xs">
            Likely uses the win rates above. If all close is the full value of every open deal in
            the quarter that is not excluded.
          </p>
          <h3 className="mt-5 font-semibold">Deals that would close the gap</h3>
          {r.gap === null ? (
            <p className="text-mute mt-2 text-sm">
              No target is set for {data.quarter.label}. Set one in Targets below to see the gap.
            </p>
          ) : r.gap <= 0 ? (
            <p className="text-mute mt-2 text-sm">No gap on this plan.</p>
          ) : r.unreachable ? (
            <p className="text-mute mt-2 text-sm">
              Winning every open deal still leaves you short. Bring deals forward or add new ones.
            </p>
          ) : (
            <>
              <ul className="divide-line mt-2 divide-y">
                {r.closers.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{c.account}</div>
                      <div className="text-mute truncate text-xs">
                        {c.name} · {GRADE_NAME[c.grade]} · closes{" "}
                        {fmt.day(c.closeAt, { year: false })}
                      </div>
                    </div>
                    <b className="tabular-nums">{money(c.amount)}</b>
                  </li>
                ))}
              </ul>
              <p className="text-mute mt-1 text-xs">
                The fewest deals left to chance whose full value covers the {money(r.gap)} gap.
              </p>
            </>
          )}
        </section>
      </div>

      <section aria-labelledby="pbm-h" className="bg-card rounded-card p-4 md:p-[26px]">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pbm-h" className="text-lg font-semibold">
            Projected by month
          </h2>
          {r.monthTarget !== null && (
            <span className="text-mute text-xs">
              dashed line: monthly target (a third of the quarter&apos;s)
            </span>
          )}
        </div>
        <MonthChart
          months={r.months.map((m) => ({
            ...m,
            label: fmt.day(m.start, { year: false }).replace(/^\d+\s/, ""),
          }))}
          max={chartMax}
          target={r.monthTarget}
          money={money}
        />
        <ul aria-label="Legend" className="mt-3 flex flex-wrap gap-4 text-xs">
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="bg-ink size-3 rounded-full" />
            In {data.quarter.label}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-3 rounded-full bg-[#c8c8c8]" />
            After the quarter
          </li>
        </ul>
      </section>

      <section
        id="plan-deals"
        aria-labelledby="deals-h"
        className="bg-card rounded-card scroll-mt-20 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="deals-h" className="text-lg font-semibold">
            Deals in the plan
          </h2>
          <span className="text-mute text-xs">
            Count it adds full value; leave to chance uses the win rate
          </span>
        </div>
        {quarterDeals.length === 0 ? (
          <p className="text-mute py-8 text-center text-sm">
            No open deals are expected to close in {data.quarter.label}.
          </p>
        ) : (
          <ul className="divide-line mt-2 divide-y">
            {[...quarterDeals]
              .sort((a, b) => a.closeAt - b.closeAt)
              .map((d) => (
                <li
                  key={d.id}
                  className={cn(
                    "grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-3 md:grid-cols-[1fr_80px_90px_70px_auto]",
                    !d.inQuarter && "opacity-50",
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{d.account}</div>
                    <div className="text-mute truncate text-xs">
                      {d.name} · {d.stage}
                      <span className="md:hidden"> · {GRADE_NAME[d.grade]}</span>
                      {!d.inQuarter && ` · after ${data.quarter.label}`}
                    </div>
                  </div>
                  <span className="hidden text-sm md:block">{GRADE_NAME[d.grade]}</span>
                  <b className="text-right tabular-nums md:text-left">{money(d.amount)}</b>
                  <span className="hidden text-sm md:block">
                    {fmt.day(d.closeAt, { year: false })}
                  </span>
                  <div
                    role="group"
                    aria-label={`${d.account}, ${d.name}`}
                    className="bg-soft col-span-2 inline-flex justify-self-start rounded-full p-0.5 md:col-span-1"
                  >
                    {MODES.map((m) => (
                      <button
                        key={m.mode}
                        type="button"
                        aria-pressed={d.mode === m.mode}
                        onClick={() => {
                          setPlan("CUSTOM");
                          setModes((x) => ({ ...x, [d.id]: m.mode }));
                        }}
                        className="aria-pressed:bg-ink aria-pressed:text-shell h-8 rounded-full px-3 text-xs font-medium"
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Mini({
  label,
  value,
  danger,
}: {
  label: React.ReactNode;
  value: string;
  danger?: boolean;
}) {
  return (
    <div className="border-line flex items-center justify-between border-b py-2 text-sm last:border-b-0">
      <span>{label}</span>
      <b className={cn("tabular-nums", danger && "text-danger")}>{value}</b>
    </div>
  );
}

/**
 * Six bars with the monthly target as a dashed line, labelled at its right end in a gutter of its
 * own; the values sit under the bars, so the line never crosses a number.
 */
function MonthChart({
  months,
  max,
  target,
  money,
}: {
  months: { start: number; inQuarter: boolean; value: number; label: string }[];
  max: number;
  target: number | null;
  money: (n: number) => string;
}) {
  const H = 150;
  return (
    <div className="mt-4">
      <div
        role="img"
        aria-label={`Projected by month: ${months
          .map((m) => `${m.label} ${money(m.value)}`)
          .join(", ")}${target !== null ? `. Monthly target ${money(target)}.` : "."}`}
        className="relative pr-[92px]"
        style={{ height: H }}
      >
        <div className="flex h-full items-end gap-2 md:gap-4">
          {months.map((m) => (
            <div key={m.start} className="flex h-full flex-1 items-end">
              <div
                className={cn(
                  "w-full rounded-t-lg rounded-b-md",
                  m.inQuarter ? "bg-ink" : "bg-[#c8c8c8]",
                )}
                style={{ height: `${Math.max(m.value ? 3 : 0, (m.value / max) * 100)}%` }}
              />
            </div>
          ))}
        </div>
        {target !== null && (
          <div
            aria-hidden
            className="absolute right-0 left-0 flex items-center"
            style={{ bottom: `${(target / max) * 100}%`, transform: "translateY(50%)" }}
          >
            <span className="border-danger flex-1 border-t-2 border-dashed" />
            <span className="border-danger text-danger bg-card ml-1 w-[88px] shrink-0 truncate rounded-full border px-1.5 py-0.5 text-center text-[10px] font-semibold">
              Target {money(target)}
            </span>
          </div>
        )}
      </div>
      <div className="flex gap-2 pr-[92px] md:gap-4">
        {months.map((m) => (
          <div key={m.start} className="flex-1 pt-2 text-center text-xs leading-tight">
            <b className="block tabular-nums">{m.value ? money(m.value) : "-"}</b>
            <span className="text-mute">{m.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
