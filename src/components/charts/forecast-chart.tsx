"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { ForecastMonth } from "@/modules/dashboards/types";

const SERIES = [
  { key: "closed", label: "Closed", fill: "var(--ink)", swatch: "bg-ink" },
  { key: "commit", label: "Commit", fill: "var(--chart-2)", swatch: "bg-chart-2" },
  { key: "best", label: "Best case", fill: "url(#forecast-hatch)", swatch: "hatch" },
] as const;

const HATCH =
  "bg-[repeating-linear-gradient(45deg,var(--chart-2)_0_2px,var(--card)_2px_5px)] border border-chart-2";

/**
 * Monthly forecast (E6-01; design system, "Charts"): closed, commit and best case as pill bars.
 * The three series differ by fill and pattern, never by shade alone, with a legend and a
 * "View as table" switch. Values are a year, in the organisation's currency.
 */
export function ForecastChart({ months }: { months: ForecastMonth[] }) {
  const fmt = useFormat();
  const [asTable, setAsTable] = useState(false);
  const empty = months.every((m) => !m.closed && !m.commit && !m.best);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {SERIES.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn("size-3 rounded-full", s.swatch === "hatch" ? HATCH : s.swatch)}
              />
              {s.label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          className="bg-soft hover:bg-line rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
        >
          {asTable ? "View as chart" : "View as table"}
        </button>
      </div>

      {empty ? (
        <p className="text-mute py-10 text-center text-sm">No deals close in these months yet.</p>
      ) : asTable ? (
        <div className="overflow-x-auto">
          <table aria-label="Forecast by month" className="w-full min-w-[420px] text-sm">
            <thead>
              <tr className="text-mute text-left text-xs">
                <th scope="col" className="py-1.5 font-medium">
                  Month
                </th>
                {SERIES.map((s) => (
                  <th key={s.key} scope="col" className="py-1.5 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.key} className="border-line border-t">
                  <th
                    scope="row"
                    className={cn("py-2 text-left", m.current ? "font-bold" : "font-medium")}
                  >
                    {m.label}
                    {m.current && <span className="text-mute font-normal"> (now)</span>}
                  </th>
                  {SERIES.map((s) => (
                    <td key={s.key} className="py-2 text-right tabular-nums">
                      {m[s.key] ? fmt.money(m[s.key]) : "-"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          role="img"
          aria-label={`Forecast by month. ${months
            .filter((m) => m.closed || m.best)
            .map(
              (m) =>
                `${m.label}: closed ${fmt.moneyCompact(m.closed)}, commit ${fmt.moneyCompact(m.commit)}, best case ${fmt.moneyCompact(m.best)}`,
            )
            .join("; ")}.`}
          data-testid="forecast-chart"
          className="h-[260px] w-full"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={months}
              barGap={2}
              barCategoryGap="22%"
              margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            >
              <defs>
                <pattern
                  id="forecast-hatch"
                  width="5"
                  height="5"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="5" height="5" fill="var(--card)" />
                  <rect width="2" height="5" fill="var(--chart-2)" />
                </pattern>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 4" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "var(--mute)" }}
              />
              <YAxis
                width={52}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "var(--mute)" }}
                tickFormatter={(v: number) => fmt.moneyCompact(v)}
              />
              <Tooltip
                cursor={{ fill: "var(--soft)" }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="bg-ink text-shell rounded-[14px] px-3 py-2 text-xs shadow-lg">
                      <p className="mb-1 font-bold">{label}</p>
                      {SERIES.map((s) => (
                        <p key={s.key} className="flex justify-between gap-4 tabular-nums">
                          <span>{s.label}</span>
                          <span>
                            {fmt.money(Number((payload[0]!.payload as ForecastMonth)[s.key]))}
                          </span>
                        </p>
                      ))}
                    </div>
                  ) : null
                }
              />
              {SERIES.map((s) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={s.fill}
                  stroke={s.key === "best" ? "var(--chart-2)" : undefined}
                  radius={999}
                  maxBarSize={14}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
