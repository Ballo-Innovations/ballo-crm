"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Pin, PinOff, Play, Plus, Share2, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ResultView } from "@/components/reports/report-result";
import { ReportSummary, ReportWords } from "@/components/assist/report-words";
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
import {
  type ReportDefinition,
  type ReportLabels,
  type ReportResult,
  type ReportSource,
  type SavedReportRow,
} from "@/modules/reports/types";

const INPUT =
  "bg-soft focus:border-ink focus:bg-card h-10 min-w-0 rounded-full border-[1.5px] border-transparent px-3.5 text-sm outline-none";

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
  labels,
}: {
  reports: SavedReportRow[];
  open: SavedReportRow | null;
  initialDefinition: ReportDefinition;
  initialResult: ReportResult | "error";
  canShare: boolean;
  /** The organisation's names for stored keys, by source (page review). */
  labels?: Record<ReportSource, ReportLabels>;
}) {
  const router = useRouter();
  const [def, setDef] = useState<ReportDefinition>(initialDefinition);
  const [result, setResult] = useState<ReportResult | "error">(initialResult);
  const [stale, setStale] = useState(false);
  const [name, setName] = useState(open?.name ?? "");
  const [deleting, setDeleting] = useState(false);
  const [running, startRun] = useTransition();
  const [saving, startSave] = useTransition();
  const mine = open?.mine ?? false;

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
          <ReportWords
            def={def}
            onBuilt={(d) => {
              setDef(d);
              run(1, d);
            }}
          />
          <ReportSummary
            def={def}
            labels={labels?.[def.source]}
            onRemoveFilter={(i) => {
              const d = { ...def, filters: def.filters.filter((_, j) => j !== i) };
              setDef(d);
              run(1, d);
            }}
          />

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
          labels={labels?.[def.source]}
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
            {/* Page review: the whole name shows, with what is true of it on a quiet line. */}
            <Link
              href={`/reports?r=${r.id}`}
              aria-current={r.id === openId ? "page" : undefined}
              className={cn(
                "flex flex-col rounded-xl px-2.5 py-2 text-sm",
                r.id === openId ? "bg-ink text-shell" : "hover:bg-soft",
              )}
            >
              <span className="break-words">{r.name}</span>
              {(r.definition.pinned || (r.shared && r.mine)) && (
                <span
                  className={cn("text-xs", r.id === openId ? "text-shell/70" : "text-mute")}
                  data-report-status
                >
                  {[r.definition.pinned && "On your dashboard", r.shared && r.mine && "Shared"]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
