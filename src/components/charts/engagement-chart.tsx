"use client";

import { useVocabulary } from "@/components/industry/industry-provider";
import { useState } from "react";
import { Info } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  ENGAGEMENT_CHART_GROUPS,
  ENGAGEMENT_TYPES,
  type EngagementChartGroup,
  type EngagementMonth,
} from "@/modules/engagement/types";

const STYLE: Record<EngagementChartGroup, { fill: string; swatch: string }> = {
  tours: { fill: "var(--ink)", swatch: "bg-ink" },
  meetings: { fill: "var(--chart-2)", swatch: "bg-chart-2" },
  contact: { fill: "url(#engagement-hatch)", swatch: "hatch" },
  notes: { fill: "var(--chart-3)", swatch: "bg-chart-3" },
};

const HATCH =
  "bg-[repeating-linear-gradient(45deg,var(--chart-2)_0_2px,var(--card)_2px_5px)] border border-chart-2";

const MEANING =
  "Each bar is the number of engagement events logged in that month, stacked by kind. Tours and demos move the engagement score most (25 and 20 points), so a month heavy in them means accounts are warming up. A falling total means less contact with customers.";

/**
 * Engagement events per month for the last 12 months (E3-06; design system, "Charts"): stacked
 * pill bars by kind of event, a legend, a "what this means" note and a "View as table" switch
 * that lists every event type. It follows the log's filters, so its totals match the log.
 */
export function EngagementChart({
  months,
  filtered,
}: {
  months: EngagementMonth[];
  filtered: boolean;
}) {
  const ENGAGEMENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const [asTable, setAsTable] = useState(false);
  const total = months.reduce((n, m) => n + m.total, 0);
  const shownTypes = ENGAGEMENT_TYPES.filter((t) => months.some((m) => m.byType[t] > 0));

  return (
    <section
      aria-labelledby="engagement-chart-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 id="engagement-chart-h" className="text-lg font-semibold">
              Engagement by month
            </h2>
            <Popover>
              <PopoverTrigger
                aria-label="What this means"
                className="text-mute hover:bg-soft hover:text-ink grid size-8 place-items-center rounded-full"
              >
                <Info className="size-4" />
              </PopoverTrigger>
              <PopoverContent
                side="bottom"
                align="start"
                className="bg-ink text-shell w-72 rounded-[14px] border-0 p-3 text-xs leading-snug"
              >
                <p className="mb-1 font-bold">What this means</p>
                <p>{MEANING}</p>
              </PopoverContent>
            </Popover>
          </div>
          <p className="text-mute text-sm">
            Events per month, last 12 months{filtered ? ", matching your filters" : ""}
          </p>
        </div>
        <div className="text-right" data-testid="engagement-chart-total">
          <p className="text-[28px] leading-none font-bold tabular-nums">{total}</p>
          <p className="text-mute text-xs">
            {total === 1 ? "event" : "events"} in the last 12 months
          </p>
        </div>
      </div>

      {total === 0 ? (
        <p className="text-mute py-10 text-center text-sm" data-testid="engagement-chart-empty">
          {filtered
            ? "No events in the last 12 months match these filters."
            : `No events in the last 12 months yet. Log a ${ENGAGEMENT_TYPE_LABEL.DC_TOUR.toLowerCase()}, ${ENGAGEMENT_TYPE_LABEL.DEMO.toLowerCase()} or ${ENGAGEMENT_TYPE_LABEL.MEETING.toLowerCase()} to see it here.`}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {ENGAGEMENT_CHART_GROUPS.map((g) => (
                <li key={g.key} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={cn(
                      "size-3 rounded-full",
                      STYLE[g.key].swatch === "hatch" ? HATCH : STYLE[g.key].swatch,
                    )}
                  />
                  {g.label}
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

          {asTable ? (
            <div className="overflow-x-auto">
              <table aria-label="Engagement events by month" className="w-full text-sm">
                <thead>
                  <tr className="text-mute text-left text-xs">
                    <th scope="col" className="py-1.5 pr-3 font-medium">
                      Month
                    </th>
                    {shownTypes.map((t) => (
                      <th key={t} scope="col" className="px-2 py-1.5 text-right font-medium">
                        {ENGAGEMENT_TYPE_LABEL[t]}
                      </th>
                    ))}
                    <th scope="col" className="py-1.5 pl-2 text-right font-semibold">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.key} className="border-line border-t" data-month={m.key}>
                      <th scope="row" className="py-2 pr-3 text-left font-medium whitespace-nowrap">
                        {m.label}
                      </th>
                      {shownTypes.map((t) => (
                        <td key={t} className="px-2 py-2 text-right tabular-nums">
                          {m.byType[t] || "-"}
                        </td>
                      ))}
                      <td data-total className="py-2 pl-2 text-right font-semibold tabular-nums">
                        {m.total}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div
              role="img"
              aria-label={`Engagement events per month. ${months
                .map((m) => `${m.label}: ${m.total}`)
                .join("; ")}.`}
              data-testid="engagement-chart"
              className="h-[240px] w-full"
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={months}
                  barCategoryGap="18%"
                  margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
                >
                  <defs>
                    <pattern
                      id="engagement-hatch"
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
                    interval="preserveStartEnd"
                    minTickGap={4}
                    tick={{ fontSize: 11, fill: "var(--mute)" }}
                  />
                  <YAxis
                    width={32}
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "var(--mute)" }}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--soft)" }}
                    content={({ active, payload, label }) => {
                      const m = active
                        ? (payload?.[0]?.payload as EngagementMonth | undefined)
                        : undefined;
                      return m ? (
                        <div className="bg-ink text-shell rounded-[14px] px-3 py-2 text-xs shadow-lg">
                          <p className="mb-1 font-bold">
                            {label}: {m.total} {m.total === 1 ? "event" : "events"}
                          </p>
                          {ENGAGEMENT_TYPES.filter((t) => m.byType[t] > 0).map((t) => (
                            <p key={t} className="flex justify-between gap-4 tabular-nums">
                              <span>{ENGAGEMENT_TYPE_LABEL[t]}</span>
                              <span>{m.byType[t]}</span>
                            </p>
                          ))}
                        </div>
                      ) : null;
                    }}
                  />
                  {ENGAGEMENT_CHART_GROUPS.map((g) => (
                    <Bar
                      key={g.key}
                      dataKey={(m: EngagementMonth) => m.byGroup[g.key]}
                      name={g.label}
                      stackId="events"
                      fill={STYLE[g.key].fill}
                      stroke="var(--card)"
                      strokeWidth={2}
                      radius={6}
                      maxBarSize={22}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </section>
  );
}
