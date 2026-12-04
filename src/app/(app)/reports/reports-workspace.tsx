"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Pin, PinOff, Play, Plus, Share2, Trash2, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ResultView } from "@/components/reports/report-result";
import { useFormat } from "@/components/shared/organisation-locale";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  addStarterReportsAction,
  createReportAction,
  deleteReportAction,
  pinReportAction,
  runReportAction,
  shareReportAction,
  updateReportAction,
} from "@/modules/reports/actions";
import { fieldOf, formatCell, opsFor } from "@/modules/reports/service";
import {
  FILTER_OP_LABEL,
  MAX_COLUMNS,
  MAX_FILTERS,
  MEASURE_LABEL,
  REPORT_SOURCES,
  SOURCE_FIELDS,
  SOURCE_LABEL,
  VIEWS,
  type MeasureFn,
  type ReportDefinition,
  type ReportResult,
  type ReportSource,
  type SavedReportRow,
} from "@/modules/reports/types";

const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-10 rounded-full border-[1.5px] border-transparent px-3.5 text-sm outline-none";
const INPUT =
  "bg-soft focus:border-ink focus:bg-card h-10 min-w-0 rounded-full border-[1.5px] border-transparent px-3.5 text-sm outline-none";
const VIEW_LABEL = { table: "Table", bar: "Bar chart", line: "Line chart" } as const;

/** Export link for any definition (saved or not). */
function exportHref(def: ReportDefinition) {
  return `/reports/export?d=${encodeURIComponent(JSON.stringify(def))}`;
}

export function ReportsWorkspace({
  reports,
  open,
  initialDefinition,
  initialResult,
  canShare,
}: {
  reports: SavedReportRow[];
  open: SavedReportRow | null;
  initialDefinition: ReportDefinition;
  initialResult: ReportResult | "error";
  canShare: boolean;
}) {
  const fmt = useFormat();
  const router = useRouter();
  const [def, setDef] = useState<ReportDefinition>(initialDefinition);
  const [result, setResult] = useState<ReportResult | "error">(initialResult);
  const [stale, setStale] = useState(false);
  const [name, setName] = useState(open?.name ?? "");
  const [deleting, setDeleting] = useState(false);
  const [running, startRun] = useTransition();
  const [saving, startSave] = useTransition();
  const mine = open?.mine ?? false;

  function change(next: Partial<ReportDefinition>) {
    setDef((d) => ({ ...d, ...next }));
    setStale(true);
  }

  function run(page = 1, d = def) {
    startRun(async () => {
      const res = await runReportAction(d, page).catch(() => null);
      if (!res?.ok) {
        notify.error(res?.error.message ?? "The report didn't run. Try again.");
        return;
      }
      setResult(res.data);
      setStale(false);
    });
  }

  function save(asCopy: boolean) {
    startSave(async () => {
      const input = { name, definition: def };
      const res =
        open && mine && !asCopy
          ? await updateReportAction(open.id, input).catch(() => null)
          : await createReportAction(input).catch(() => null);
      if (!res?.ok) {
        notify.error(res?.error.message ?? "The report wasn't saved. Try again.");
        return;
      }
      notify.success("Report saved");
      router.push(`/reports?r=${res.data}`);
      router.refresh();
    });
  }

  function act(
    work: () => Promise<{ ok: boolean; error?: { message: string } } | null>,
    done: string,
  ) {
    startSave(async () => {
      const res = await work().catch(() => null);
      if (!res?.ok) {
        notify.error(res?.error?.message ?? "That didn't work. Try again.");
        return;
      }
      notify.success(done);
      router.refresh();
    });
  }

  const fields = SOURCE_FIELDS[def.source];
  const groupable = fields.filter((f) => f.kind !== "number" && f.kind !== "money");
  const measurable = fields.filter((f) => f.kind === "number" || f.kind === "money");
  const own = reports.filter((r) => r.mine);
  const shared = reports.filter((r) => !r.mine);

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside aria-label="Saved reports" className="bg-card rounded-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Saved reports</h2>
          <Link
            href="/reports"
            className="hover:bg-soft rounded-full px-2.5 py-1 text-sm font-semibold"
          >
            <Plus aria-hidden className="mr-1 inline size-4" />
            New
          </Link>
        </div>
        {own.length === 0 && (
          <div className="text-mute flex flex-col gap-2 text-sm">
            <p>You have no saved reports yet.</p>
            <AppButton
              size="sm"
              variant="secondary"
              loading={saving}
              onClick={() => act(addStarterReportsAction, "Starter reports added")}
            >
              Add the starter reports
            </AppButton>
          </div>
        )}
        <ReportList title="Mine" reports={own} openId={open?.id} />
        <ReportList title="Shared with everyone" reports={shared} openId={open?.id} />
      </aside>

      <div className="flex min-w-0 flex-col gap-4">
        <section
          aria-label="Report builder"
          className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold">About</span>
              <select
                aria-label="Report source"
                className={SELECT}
                value={def.source}
                onChange={(e) => {
                  const source = e.target.value as ReportSource;
                  change({
                    source,
                    columns: SOURCE_FIELDS[source].slice(0, 5).map((f) => f.key),
                    filters: [],
                    groupBy: null,
                    measure: { fn: "count", field: null },
                    view: "table",
                  });
                }}
              >
                {REPORT_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold">Group by</span>
              <select
                aria-label="Group by"
                className={SELECT}
                value={def.groupBy ?? ""}
                onChange={(e) => {
                  const groupBy = e.target.value || null;
                  change({ groupBy, view: groupBy ? def.view : "table" });
                }}
              >
                <option value="">No grouping</option>
                {groupable.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                    {f.kind === "date" ? " (month)" : ""}
                  </option>
                ))}
              </select>
            </label>
            {def.groupBy && (
              <>
                <label className="flex flex-col gap-1">
                  <span className="text-[13px] font-semibold">Measure</span>
                  <select
                    aria-label="Measure"
                    className={SELECT}
                    value={
                      def.measure.fn === "count"
                        ? "count"
                        : `${def.measure.fn}:${def.measure.field}`
                    }
                    onChange={(e) => {
                      const [fn, field] = e.target.value.split(":");
                      change({
                        measure: {
                          fn: (fn as MeasureFn) ?? "count",
                          field: field ?? null,
                        },
                      });
                    }}
                  >
                    <option value="count">Count of records</option>
                    {measurable.flatMap((f) =>
                      (["sum", "avg"] as const).map((fn) => (
                        <option key={fn + f.key} value={`${fn}:${f.key}`}>
                          {MEASURE_LABEL[fn]} of {f.label.toLowerCase()}
                        </option>
                      )),
                    )}
                  </select>
                </label>
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-[13px] font-semibold">Show as</legend>
                  <div className="bg-soft flex rounded-full p-1">
                    {VIEWS.map((v) => (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={def.view === v}
                        onClick={() => change({ view: v })}
                        className={cn(
                          "rounded-full px-3 py-1 text-sm font-semibold",
                          def.view === v ? "bg-ink text-shell" : "hover:bg-line",
                        )}
                      >
                        {VIEW_LABEL[v]}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </>
            )}
          </div>

          {!def.groupBy && (
            <fieldset>
              <legend className="mb-2 text-[13px] font-semibold">
                Columns <span className="text-mute font-normal">(up to {MAX_COLUMNS})</span>
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {fields.map((f) => {
                  const on = def.columns.includes(f.key);
                  return (
                    <button
                      key={f.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        change({
                          columns: on
                            ? def.columns.filter((c) => c !== f.key)
                            : fields
                                .map((x) => x.key)
                                .filter((k) => k === f.key || def.columns.includes(k)),
                        })
                      }
                      className={cn(
                        "rounded-full px-3 py-1.5 text-sm font-semibold",
                        on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                      )}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-semibold">Filters</legend>
            {def.filters.length === 0 && (
              <p className="text-mute text-sm">Every record you can see is included.</p>
            )}
            {def.filters.map((flt, i) => {
              const field = fieldOf(def.source, flt.field) ?? fields[0]!;
              const setFilter = (next: Partial<typeof flt>) =>
                change({ filters: def.filters.map((x, j) => (j === i ? { ...x, ...next } : x)) });
              return (
                <div key={i} className="flex flex-wrap items-center gap-2" data-filter-row>
                  <select
                    aria-label={`Filter ${i + 1} field`}
                    className={SELECT}
                    value={flt.field}
                    onChange={(e) => {
                      const f = fieldOf(def.source, e.target.value)!;
                      setFilter({ field: f.key, op: opsFor(f)[0]!, value: f.values?.[0] ?? "" });
                    }}
                  >
                    {fields.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`Filter ${i + 1} condition`}
                    className={SELECT}
                    value={flt.op}
                    onChange={(e) => setFilter({ op: e.target.value as typeof flt.op })}
                  >
                    {opsFor(field).map((op) => (
                      <option key={op} value={op}>
                        {FILTER_OP_LABEL[op]}
                      </option>
                    ))}
                  </select>
                  {field.kind === "enum" ? (
                    <select
                      aria-label={`Filter ${i + 1} value`}
                      className={SELECT}
                      value={flt.value}
                      onChange={(e) => setFilter({ value: e.target.value })}
                    >
                      {field.values?.map((v) => (
                        <option key={v} value={v}>
                          {formatCell(field, v, fmt.currency)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      aria-label={`Filter ${i + 1} value`}
                      className={cn(INPUT, "w-44")}
                      type={
                        field.kind === "date" ? "date" : field.kind === "text" ? "text" : "number"
                      }
                      placeholder={field.kind === "money" ? "Kwacha" : undefined}
                      value={flt.value}
                      onChange={(e) => setFilter({ value: e.target.value })}
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`Remove filter ${i + 1}`}
                    onClick={() => change({ filters: def.filters.filter((_, j) => j !== i) })}
                    className="hover:bg-soft grid size-9 place-items-center rounded-full"
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                </div>
              );
            })}
            {def.filters.length < MAX_FILTERS && (
              <button
                type="button"
                className="hover:bg-soft self-start rounded-full px-3 py-1.5 text-sm font-semibold"
                onClick={() => {
                  const f = fields[0]!;
                  change({
                    filters: [
                      ...def.filters,
                      { field: f.key, op: opsFor(f)[0]!, value: f.values?.[0] ?? "" },
                    ],
                  });
                }}
              >
                <Plus aria-hidden className="mr-1 inline size-4" />
                Add a filter
              </button>
            )}
          </fieldset>

          <div className="flex flex-wrap items-center gap-2">
            <AppButton size="sm" icon={Play} loading={running} onClick={() => run(1)}>
              Run report
            </AppButton>
            <a
              href={exportHref(def)}
              className="bg-soft hover:bg-line inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold"
            >
              <Download aria-hidden className="size-4" />
              Export CSV
            </a>
            {stale && (
              <span className="text-mute text-sm">Changed. Run it to see the new figures.</span>
            )}
          </div>

          <form
            className="border-line flex flex-wrap items-center gap-2 border-t pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              save(false);
            }}
          >
            <input
              aria-label="Report name"
              placeholder="Name the report"
              className={cn(INPUT, "w-64")}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <AppButton
              type="submit"
              size="sm"
              variant="secondary"
              loading={saving}
              disabled={!name.trim()}
            >
              {open && mine ? "Save changes" : "Save report"}
            </AppButton>
            {open && (
              <AppButton
                type="button"
                size="sm"
                variant="secondary"
                disabled={!name.trim() || saving}
                onClick={() => save(true)}
              >
                Save as a copy
              </AppButton>
            )}
            {open && mine && (
              <span className="ml-auto flex flex-wrap gap-1">
                <AppButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={open.definition.pinned ? PinOff : Pin}
                  onClick={() =>
                    act(
                      () => pinReportAction(open.id, !open.definition.pinned),
                      open.definition.pinned
                        ? "Taken off your dashboard"
                        : "Pinned to your dashboard",
                    )
                  }
                >
                  {open.definition.pinned ? "Unpin" : "Pin to dashboard"}
                </AppButton>
                {canShare && (
                  <AppButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon={Share2}
                    onClick={() =>
                      act(
                        () => shareReportAction(open.id, !open.shared),
                        open.shared ? "No longer shared" : "Shared with everyone",
                      )
                    }
                  >
                    {open.shared ? "Stop sharing" : "Share"}
                  </AppButton>
                )}
                <AppButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={Trash2}
                  onClick={() => setDeleting(true)}
                >
                  Delete
                </AppButton>
              </span>
            )}
          </form>
          {open && !mine && (
            <p className="text-mute text-sm">Shared by {open.owner}. Save a copy to change it.</p>
          )}
        </section>

        <ResultView
          def={def}
          result={result}
          running={running}
          onPage={(p) => run(p)}
          onRetry={() => run(1)}
        />
      </div>

      {open && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          destructive
          title={`Delete ${open.name}?`}
          description={
            open.shared
              ? "It is shared, so it goes for everyone. The records it shows are not touched."
              : "The records it shows are not touched."
          }
          actionLabel="Delete report"
          busyLabel="Deleting"
          busy={saving}
          onConfirm={() =>
            startSave(async () => {
              const res = await deleteReportAction(open.id).catch(() => null);
              setDeleting(false);
              if (!res?.ok) {
                notify.error(res?.error.message ?? "The report wasn't deleted. Try again.");
                return;
              }
              notify.success("Report deleted");
              router.push("/reports");
              router.refresh();
            })
          }
        />
      )}
    </div>
  );
}

function ReportList({
  title,
  reports,
  openId,
}: {
  title: string;
  reports: SavedReportRow[];
  openId?: string;
}) {
  if (!reports.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-mute text-xs font-semibold tracking-wide uppercase">{title}</h3>
      <ul className="flex flex-col">
        {reports.map((r) => (
          <li key={r.id}>
            <Link
              href={`/reports?r=${r.id}`}
              aria-current={r.id === openId ? "page" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-xl px-2.5 py-2 text-sm",
                r.id === openId ? "bg-ink text-shell" : "hover:bg-soft",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              {r.definition.pinned && <Pin aria-label="Pinned" className="size-3.5 shrink-0" />}
              {r.shared && r.mine && <Pill>Shared</Pill>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
