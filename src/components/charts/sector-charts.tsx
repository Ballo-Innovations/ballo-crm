"use client";

import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useFormat } from "@/components/shared/organisation-locale";
import type { MixSlice, TrendPoint } from "@/modules/dashboards/types";

/** ARR over the last twelve months as a line (design system, "Charts": 3px ink, a dot a point). */
export function ArrTrendChart({ points }: { points: TrendPoint[] }) {
  const fmt = useFormat();
  const last = points.at(-1);
  const first = points[0];
  if (!last || points.every((p) => p.arr === 0)) {
    return (
      <p className="text-mute py-8 text-center text-sm">No recurring revenue in this sector yet.</p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div
        role="img"
        aria-label={`ARR trend: ${fmt.moneyCompact(first!.arr)} in ${first!.label}, ${fmt.moneyCompact(last.arr)} now.`}
        data-testid="arr-trend"
        className="h-[220px] w-full"
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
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
              cursor={{ stroke: "var(--line)" }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="bg-ink text-shell rounded-[14px] px-3 py-2 text-xs shadow-lg">
                    <p className="font-bold">{label}</p>
                    <p className="tabular-nums">ARR {fmt.money(Number(payload[0]!.value))}</p>
                  </div>
                ) : null
              }
            />
            <Line
              type="monotone"
              dataKey="arr"
              stroke="var(--ink)"
              strokeWidth={3}
              strokeLinejoin="round"
              dot={{ r: 4, fill: "var(--ink)", stroke: "var(--card)", strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-mute text-xs">
        {fmt.moneyCompact(first!.arr)} in {first!.label}, {fmt.moneyCompact(last.arr)} now.
      </p>
    </div>
  );
}

const FILLS = ["var(--ink)", "var(--chart-2)", "var(--chart-3)", "url(#mix-hatch)"];
const SWATCH = [
  "bg-ink",
  "bg-chart-2",
  "bg-chart-3",
  "bg-[repeating-linear-gradient(45deg,var(--chart-2)_0_2px,var(--card)_2px_5px)] border border-chart-2",
];

/** Product mix as a donut with the total in the middle and a legend with values beside it. */
export function ProductMixChart({ slices }: { slices: MixSlice[] }) {
  const fmt = useFormat();
  if (!slices.length) {
    return (
      <p className="text-mute py-8 text-center text-sm">No services sold in this sector yet.</p>
    );
  }
  // Four fills are told apart reliably; smaller products are grouped as "Other".
  const shown =
    slices.length > 4
      ? [
          ...slices.slice(0, 3),
          {
            code: "OTHER",
            name: `Other (${slices.length - 3} products)`,
            arr: slices.slice(3).reduce((n, s) => n + s.arr, 0),
            share: slices.slice(3).reduce((n, s) => n + s.share, 0),
          },
        ]
      : slices;
  const total = slices.reduce((n, s) => n + s.arr, 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div
        role="img"
        aria-label={`Product mix: ${shown.map((s) => `${s.name} ${Math.round(s.share * 100)}%`).join(", ")}.`}
        data-testid="product-mix"
        className="relative size-[190px] shrink-0"
      >
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <defs>
              <pattern
                id="mix-hatch"
                width="5"
                height="5"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="5" height="5" fill="var(--card)" />
                <rect width="2" height="5" fill="var(--chart-2)" />
              </pattern>
            </defs>
            <Pie
              data={shown}
              dataKey="arr"
              nameKey="name"
              innerRadius={61}
              outerRadius={95}
              paddingAngle={2}
              stroke="var(--card)"
              strokeWidth={3}
              isAnimationActive={false}
            >
              {shown.map((s, i) => (
                <Cell key={s.code} fill={FILLS[i]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <span>
            <span className="block text-[22px] leading-none font-bold tabular-nums">
              {fmt.moneyCompact(total)}
            </span>
            <span className="text-mute text-xs">ARR</span>
          </span>
        </div>
      </div>
      <ul aria-label="Product mix" className="flex w-full flex-col gap-1.5 text-sm">
        {shown.map((s, i) => (
          <li key={s.code} className="flex items-center gap-2">
            <span aria-hidden className={`size-3 shrink-0 rounded-full ${SWATCH[i]}`} />
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            <span className="text-mute tabular-nums">{Math.round(s.share * 100)}%</span>
            <span className="w-16 text-right font-semibold tabular-nums">
              {fmt.moneyCompact(s.arr)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
