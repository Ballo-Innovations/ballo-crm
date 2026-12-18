"use client";

import { useFormat } from "@/components/shared/organisation-locale";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useVocabulary } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import {
  fieldLabel,
  fieldOf,
  formatCell,
  formatMeasure,
  groupLabel,
  measureLabel,
} from "@/modules/reports/service";
import type { ReportDefinition, ReportLabels, ReportResult } from "@/modules/reports/types";

/**
 * A report's result (E17-07): a chart, a table of groups or a page of rows. Stored keys read in
 * the organisation's words (`labels`: its stage names), so do the headings (a school's
 * "Admission" and "Family" columns, page review), and a chart's money axis is compact.
 */
export function ResultView({
  def,
  result,
  running,
  onPage,
  onRetry,
  compact = false,
  labels,
}: {
  def: ReportDefinition;
  result: ReportResult | "error";
  running?: boolean;
  onPage?: (page: number) => void;
  onRetry?: () => void;
  compact?: boolean;
  labels?: ReportLabels;
}) {
  if (result === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="The report didn't run"
          text="Check its filters, then try again."
          onRetry={onRetry ?? (() => window.location.reload())}
        />
      </section>
    );
  }
  const body =
    result.total === 0 ? (
      <EmptyState
        title="Nothing matches"
        text="No records you can see match these filters. Loosen a filter or pick another source."
        actions={null}
      />
    ) : result.groups && def.view !== "table" ? (
      <ReportChart def={def} result={result} compact={compact} labels={labels} />
    ) : result.groups ? (
      <GroupTable def={def} result={result} labels={labels} />
    ) : (
      <RowTable def={def} result={result} running={running} onPage={onPage} labels={labels} />
    );
  return (
    <section
      aria-label="Report result"
      aria-busy={running}
      className={cn(
        "bg-card rounded-card flex min-w-0 flex-col gap-3",
        compact ? "p-0" : "p-4 md:p-[26px]",
      )}
    >
      {!compact && (
        <p className="text-mute text-sm" data-report-total>
          {result.total.toLocaleString("en-GB")} {result.total === 1 ? "record" : "records"}
          {result.capped && " (the first 5,000 only: add a filter to narrow it)"}
        </p>
      )}
      {body}
    </section>
  );
}

function GroupTable({
  def,
  result,
  labels,
}: {
  def: ReportDefinition;
  result: ReportResult;
  labels?: ReportLabels;
}) {
  const { currency: code, unit } = useFormat();
  const v = useVocabulary();
  const currency = { currency: code, unit };
  const g = fieldOf(def.source, def.groupBy)!;
  const measure = def.measure.fn === "count" ? "Records" : measureLabel(def, v);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-mute text-left text-xs">
            <th className="py-2 pr-4 font-semibold">{fieldLabel(def.source, g, v)}</th>
            <th className="py-2 pr-4 text-right font-semibold">{measure}</th>
            {def.measure.fn !== "count" && (
              <th className="py-2 text-right font-semibold">Records</th>
            )}
          </tr>
        </thead>
        <tbody>
          {result.groups!.map((x) => (
            <tr key={x.key} className="border-line border-t">
              <td className="py-2 pr-4">{groupLabel(g, x.key, currency, labels)}</td>
              <td className="py-2 pr-4 text-right tabular-nums">
                {formatMeasure(def, x.value, currency)}
              </td>
              {def.measure.fn !== "count" && (
                <td className="py-2 text-right tabular-nums">{x.count}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RowTable({
  def,
  result,
  running,
  onPage,
  labels,
}: {
  def: ReportDefinition;
  result: ReportResult;
  running?: boolean;
  onPage?: (page: number) => void;
  labels?: ReportLabels;
}) {
  const { currency: code, unit } = useFormat();
  const v = useVocabulary();
  const currency = { currency: code, unit };
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-mute text-left text-xs">
              {result.columns.map((c) => (
                <th
                  key={c.key}
                  className={cn(
                    "py-2 pr-4 font-semibold whitespace-nowrap",
                    (c.kind === "money" || c.kind === "number") && "text-right",
                  )}
                >
                  {fieldLabel(def.source, c, v)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r, i) => (
              <tr key={i} className="border-line border-t">
                {result.columns.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      "py-2 pr-4",
                      (c.kind === "money" || c.kind === "number") && "text-right tabular-nums",
                    )}
                  >
                    {formatCell(c, r[c.key] ?? null, currency, labels)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.pageCount > 1 && onPage && (
        <nav aria-label="Pages" className="flex items-center justify-end gap-2 text-sm">
          <AppButton
            size="sm"
            variant="secondary"
            disabled={result.page <= 1 || running}
            onClick={() => onPage(result.page - 1)}
          >
            Previous
          </AppButton>
          <span>
            Page {result.page} of {result.pageCount}
          </span>
          <AppButton
            size="sm"
            variant="secondary"
            disabled={result.page >= result.pageCount || running}
            onClick={() => onPage(result.page + 1)}
          >
            Next
          </AppButton>
        </nav>
      )}
    </>
  );
}

function ReportChart({
  def,
  result,
  compact,
  labels,
}: {
  def: ReportDefinition;
  result: ReportResult;
  compact: boolean;
  labels?: ReportLabels;
}) {
  const { currency: code, unit } = useFormat();
  const currency = { currency: code, unit };
  const g = fieldOf(def.source, def.groupBy)!;
  const data = result.groups!.map((x) => ({
    label: groupLabel(g, x.key, currency, labels),
    value: x.value,
  }));
  // Exact in the tooltip (detail), compact on the axis (K60M).
  const fmt = (v: number) => formatMeasure(def, v, currency);
  const tick = (v: number) => formatMeasure(def, v, currency, { compact: true });
  const axis = { fontSize: 12, fill: "var(--mute)" };
  return (
    <div
      className={compact ? "h-48" : "h-72"}
      role="img"
      aria-label={`Chart of ${data.length} groups`}
    >
      <ResponsiveContainer width="100%" height="100%">
        {def.view === "line" ? (
          <LineChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={tick} />
            <Tooltip formatter={(v) => fmt(Number(v))} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="var(--ink)"
              strokeWidth={2}
              dot={{ r: 3 }}
            />
          </LineChart>
        ) : (
          <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={tick} />
            <Tooltip formatter={(v) => fmt(Number(v))} cursor={{ fill: "var(--soft)" }} />
            <Bar dataKey="value" fill="var(--ink)" radius={[8, 8, 8, 8]} maxBarSize={36} />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
