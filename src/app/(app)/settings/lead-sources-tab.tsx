"use client";

import { useSettingsHref } from "@/components/settings/use-settings-href";
import { useState, useTransition } from "react";
import Link from "next/link";
import type { ChannelProvider, ConnectionStatus } from "@prisma/client";
import { Copy, Play, Plug, Unplug } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { runLeadSourceNowAction, updateLeadSourceAction } from "@/modules/leadgen/actions";
import { formValue, type ConfigField } from "@/modules/leadgen/config-form";
import {
  SOURCE_MODE_LABEL,
  SOURCE_STATUS_LABEL,
  type ChannelConnectionRow,
  type LeadSourceAdminRow,
  type LeadSourcesView,
  type SourceRunCounts,
  type SourceRunRow,
  type SourceStatus,
} from "@/modules/leadgen/types";

import { connectChannel, disconnectChannel } from "./channel-connections";

const PROVIDER_LABEL: Record<ChannelProvider, string> = {
  WHATSAPP: "WhatsApp Business",
  FACEBOOK: "Facebook Page",
  INSTAGRAM: "Instagram account",
  LINKEDIN: "LinkedIn page",
  TIKTOK: "TikTok account",
  X: "X account",
  GOOGLE_ADS: "Google Ads account",
  MAILBOX: "Mailbox",
  CALENDAR: "Calendar",
  TELEPHONY: "Phone system",
};
const PROVIDERS = Object.keys(PROVIDER_LABEL) as ChannelProvider[];

const CONNECTION_LABEL: Record<ConnectionStatus | "NONE", string> = {
  CONNECTED: "Connected",
  NEEDS_ATTENTION: "Needs attention",
  DISCONNECTED: "Disconnected",
  NONE: "Not connected",
};

const STATUS_HINT: Record<SourceStatus, string> = {
  NOT_BUILT: "This source is not built yet. It arrives with its ticket.",
  NEEDS_UPGRADE: "Your plan does not include this source.",
  NOT_SET_UP: "Connect its account or make its webhook secret before it can bring in leads.",
  OFF: "Switched off: it brings in nothing until you turn it on.",
  FAILING: "Its last run failed. The error is in the run history below.",
  ON: "On: its leads come in by themselves.",
};

/** "3 Dec 2026, 09:15" in the organisation's time zone (E12-16). */
function When({ at }: { at: Date | string | null }) {
  const fmt = useFormat();
  return <>{at ? fmt.dateTime(at) : "-"}</>;
}

/** "2 new, 3 suggested, 1 merged": only the counts that are not zero. */
function countsText(c: SourceRunCounts | null): string {
  if (!c) return "-";
  const parts = [
    [c.created, "new"],
    [c.suggested, "suggested"],
    [c.merged, "merged"],
    [c.duplicate, "repeat"],
    [c.suppressed, "on do-not-contact"],
    [c.rejected, "rejected"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, w]) => `${n} ${w}`);
  if (!parts.length) return c.fetched ? `${c.fetched} found, none new` : "Nothing new";
  return parts.join(", ");
}

function StatusPill({ status }: { status: SourceStatus }) {
  return (
    <Pill
      strong={status === "ON"}
      className={cn(
        status === "FAILING" && "border-danger text-danger bg-transparent font-semibold",
        (status === "NOT_BUILT" || status === "NEEDS_UPGRADE") && "text-mute",
      )}
    >
      {SOURCE_STATUS_LABEL[status]}
    </Pill>
  );
}

const COLUMNS: Column<LeadSourceAdminRow>[] = [
  {
    key: "source",
    header: "Source",
    cell: (s) => (
      <span className="min-w-0 leading-tight">
        <span data-source-label className="block truncate">
          {s.label}
        </span>
        <span className="text-mute block text-xs font-normal">
          {SOURCE_MODE_LABEL[s.mode]}
          {s.reviewFirst && " · always reviewed"}
        </span>
      </span>
    ),
  },
  { key: "status", header: "Status", cell: (s) => <StatusPill status={s.status} /> },
  { key: "last", header: "Last run", lowPriority: true, cell: (s) => <When at={s.lastRunAt} /> },
  { key: "next", header: "Next run", lowPriority: true, cell: (s) => <When at={s.nextRunAt} /> },
  {
    key: "lastCounts",
    header: "Last run found",
    lowPriority: true,
    cell: (s) => (s.lastRun ? countsText(s.lastRun) : "-"),
  },
  {
    key: "month",
    header: "Last 30 days",
    cell: (s) =>
      s.last30.runs
        ? `${s.last30.created + s.last30.suggested} leads in ${s.last30.runs} ${s.last30.runs === 1 ? "run" : "runs"}`
        : "-",
  },
];

/** Shown while the sources load. */
export function LeadSourcesLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading the lead sources" />
      <div className="w-full">
        <GhostRows count={6} />
      </div>
    </section>
  );
}

/**
 * Settings, Lead sources (E13-09, ADMIN only): every source the lead engine has, how it stands
 * for this organisation, its settings and runs; the channel accounts it receives through; and
 * the plan's allowance with this day's and month's use. Secrets are never shown.
 */
export function LeadSourcesTab({
  view,
  runs,
}: {
  view: LeadSourcesView | "error";
  /** The open source's run history; null when none is open or it did not load. */
  runs: SourceRunRow[] | "error" | null;
}) {
  const router = useRouter();
  const settingsHref = useSettingsHref();
  const pathname = usePathname();
  const search = useSearchParams();
  // On /settings the open source is ?open=; in a page's settings dialog ?open= is that page's
  // own record, so the source uses ?source= there.
  const openParam = pathname.startsWith("/settings") ? "open" : "source";
  const openKey = search.get(openParam);
  const [pendingOpen, startOpen] = useTransition();
  const [opening, setOpening] = useState<string | null>(null);

  function setOpen(key: string | null) {
    const next = new URLSearchParams(search);
    next.set("tab", "lead-sources");
    if (key) next.set(openParam, key);
    else next.delete(openParam);
    setOpening(key);
    startOpen(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  }

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the lead sources" onRetry={() => router.refresh()} />
      </section>
    );
  }

  const shownKey = pendingOpen ? opening : openKey;
  const open = view.sources.find((s) => s.key === shownKey) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-labelledby="lead-sources-heading"
        className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="lead-sources-heading" className="text-lg font-semibold">
            Lead sources
          </h2>
          <p className="text-mute text-sm">
            {view.sources.filter((s) => s.status === "ON" || s.status === "FAILING").length} on, of{" "}
            {view.sources.length}
          </p>
        </div>
        <p className="text-mute text-sm">
          Where new leads come from. Each source runs on its own, or receives its leads as they
          arrive; leads it is not sure about wait in{" "}
          <Link href="/leads?view=suggested" className="text-ink font-semibold underline">
            Suggested leads
          </Link>
          . What you sell and to whom is your{" "}
          <Link href={settingsHref("lead-profile")} className="text-ink font-semibold underline">
            lead profile
          </Link>
          ; people who must not be contacted are on the{" "}
          <Link href={settingsHref("dnc")} className="text-ink font-semibold underline">
            do-not-contact list
          </Link>
          .
        </p>
        <Usage view={view} />
        {view.sources.length === 0 ? (
          <EmptyState title="No lead sources" text="None are registered yet." actions={null} />
        ) : (
          <DataTable
            label="Lead sources"
            rows={view.sources}
            columns={COLUMNS}
            getRowId={(s) => s.key}
            openId={shownKey}
            onRowClick={(s) => setOpen(s.key)}
            compact={!!shownKey}
          />
        )}
      </section>

      <Connections view={view} />

      <DockedDrawer
        open={!!shownKey}
        onClose={() => setOpen(null)}
        title={open?.label ?? "Lead source"}
        subtitle={
          open ? `${SOURCE_MODE_LABEL[open.mode]} · ${SOURCE_STATUS_LABEL[open.status]}` : undefined
        }
      >
        {pendingOpen ? (
          <GhostRows count={4} />
        ) : !open ? (
          <EmptyState
            title="Source not found"
            text="There is no lead source with this name."
            actions={null}
          />
        ) : (
          <SourceDetail key={open.key} source={open} runs={runs} connections={view.connections} />
        )}
      </DockedDrawer>
    </div>
  );
}

/** The plan's daily allowance, today's use against it, and this month's totals. */
function Usage({ view }: { view: LeadSourcesView }) {
  const meters = [
    ["Web searches", view.today.searches, view.allowance.searches],
    ["Page fetches", view.today.fetches, view.allowance.fetches],
    ["AI calls", view.today.aiCalls, view.allowance.aiCalls],
  ] as const;
  return (
    <section aria-label="Plan use" className="bg-soft flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{view.planName} plan: today&apos;s use</h3>
        <Link href="/settings?tab=billing" className="text-xs font-semibold underline">
          Plans and billing
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {meters.map(([label, used, limit]) => {
          const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
          return (
            <div key={label} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-semibold">{label}</span>
                <span className="text-mute tabular-nums">
                  {limit === 0 ? "Not in your plan" : `${used} of ${limit.toLocaleString("en-GB")}`}
                </span>
              </div>
              <div
                role="meter"
                aria-label={`${label} today`}
                aria-valuemin={0}
                aria-valuemax={limit}
                aria-valuenow={Math.min(used, limit)}
                className="bg-card h-1.5 overflow-hidden rounded-full"
              >
                <div className="bg-ink h-full rounded-full" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-mute text-xs">
        This month: {view.month.runs} {view.month.runs === 1 ? "run" : "runs"},{" "}
        {view.month.searches} searches, {view.month.fetches} page fetches and {view.month.aiCalls}{" "}
        AI calls. Allowances reset each day at midnight UTC.
      </p>
    </section>
  );
}

/** One source: its state, settings, setup, connection, Run now and the run history. */
function SourceDetail({
  source,
  runs,
  connections,
}: {
  source: LeadSourceAdminRow;
  runs: SourceRunRow[] | "error" | null;
  connections: ChannelConnectionRow[];
}) {
  const locked = source.status === "NOT_BUILT" || source.status === "NEEDS_UPGRADE";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <StatusPill status={source.status} />
        <p className="text-mute text-sm">
          {source.status === "NOT_BUILT"
            ? `This source is not built yet. It arrives with ticket ${source.ticket}.`
            : source.status === "NEEDS_UPGRADE"
              ? `This source needs the ${source.planNeeded ?? "Growth"} plan.`
              : STATUS_HINT[source.status]}
        </p>
        {source.status === "NEEDS_UPGRADE" && (
          <Link href="/settings?tab=billing" className="text-sm font-semibold underline">
            See plans
          </Link>
        )}
        {source.status === "FAILING" && source.lastRun?.error && (
          <p role="alert" className="text-danger text-sm">
            {source.lastRun.error}
          </p>
        )}
      </div>

      {!locked && <SourceSettings source={source} />}
      {!locked && <RunNow source={source} />}

      {source.provider && (
        <section aria-labelledby="source-account" className="flex flex-col gap-2">
          <h3 id="source-account" className="text-sm font-semibold">
            Account
          </h3>
          <ProviderRow
            provider={source.provider}
            connections={connections.filter((c) => c.provider === source.provider)}
          />
        </section>
      )}

      {source.setup && !locked && (
        <section aria-labelledby="source-setup" className="flex flex-col gap-2">
          <h3 id="source-setup" className="text-sm font-semibold">
            Setup
          </h3>
          {source.setup.callbackUrl && <CallbackUrl url={source.setup.callbackUrl} />}
          <ol className="text-mute list-decimal pl-5 text-sm">
            {source.setup.steps.map((s) => (
              <li key={s} className="py-0.5">
                {s}
              </li>
            ))}
          </ol>
          <p className="text-mute text-xs">
            Secrets are never shown here. Make or rotate them in Settings, Integrations.
          </p>
        </section>
      )}

      {!locked && <RunHistory runs={runs} />}
    </div>
  );
}

function CallbackUrl({ url }: { url: string }) {
  return (
    <div className="bg-soft flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-4">
      <code data-callback-url className="min-w-0 flex-1 truncate font-mono text-[13px]">
        {url}
      </code>
      <AppButton
        size="sm"
        variant="ghost"
        icon={Copy}
        aria-label="Copy the callback address"
        onClick={() =>
          navigator.clipboard
            .writeText(url)
            .then(() => notify.success("Address copied"))
            .catch(() => notify.error("Copy didn't work. Select the address and copy it."))
        }
      >
        Copy
      </AppButton>
    </div>
  );
}

const SAVE_TOAST = "lead-source-errors";

/** On or off, the interval, the review threshold and the source's own settings. */
function SourceSettings({ source }: { source: LeadSourceAdminRow }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(source.enabled);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const scheduled = source.mode !== "webhook";

  function toggle() {
    const next = !enabled;
    start(async () => {
      const res = await updateLeadSourceAction(source.key, { enabled: next });
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setEnabled(next);
      notify.success(next ? `${source.label} is on` : `${source.label} is off`);
      router.refresh();
    });
  }

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const config: Record<string, string | boolean> = {};
    for (const f of source.configFields) {
      config[f.name] =
        f.kind === "boolean"
          ? fd.get(`config.${f.name}`) === "on"
          : String(fd.get(`config.${f.name}`) ?? "");
    }
    start(async () => {
      const res = await updateLeadSourceAction(source.key, {
        threshold: String(fd.get("threshold") ?? ""),
        ...(scheduled && { intervalMinutes: String(fd.get("intervalMinutes") ?? "") }),
        ...(source.configFields.length > 0 && { config }),
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        if (res.error.fields) {
          notify.error("Fix the highlighted settings", { id: SAVE_TOAST });
          const first = Object.keys(res.error.fields)[0];
          form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
        } else notify.error(res.error.message);
        return;
      }
      setErrors({});
      notify.dismiss(SAVE_TOAST);
      notify.success("Settings saved");
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="source-settings" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="source-settings" className="text-sm font-semibold">
          Settings
        </h3>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={`${source.label} on`}
          disabled={saving}
          onClick={toggle}
          className="flex items-center gap-2 text-sm font-semibold disabled:opacity-50"
        >
          <span
            aria-hidden
            className={cn(
              "relative h-6 w-11 rounded-full transition-colors",
              enabled ? "bg-ink" : "bg-line",
            )}
          >
            <span
              className={cn(
                "bg-card absolute top-0.5 size-5 rounded-full shadow transition-[left]",
                enabled ? "left-[22px]" : "left-0.5",
              )}
            />
          </span>
          {enabled ? "On" : "Off"}
        </button>
      </div>
      <form
        onSubmit={save}
        aria-label={`${source.label} settings`}
        noValidate
        className="flex flex-col gap-1"
        onChange={(e) => {
          const name = e.target instanceof HTMLElement ? e.target.getAttribute("name") : null;
          if (name && errors[name]) {
            setErrors((cur) => {
              const next = { ...cur };
              delete next[name];
              return next;
            });
          }
        }}
      >
        {scheduled && (
          <PillField
            name="intervalMinutes"
            inputMode="numeric"
            label="Minutes between runs"
            help={`Leave blank for the default, ${source.defaultIntervalMinutes ?? 60} minutes.`}
            defaultValue={source.intervalMinutes ?? ""}
            error={errors.intervalMinutes}
          />
        )}
        <PillField
          name="threshold"
          inputMode="numeric"
          label="Review threshold (0 to 100)"
          defaultValue={source.threshold}
          error={errors.threshold}
          help={
            source.reviewFirst
              ? "Leads from this source always wait in Suggested for a person to review."
              : "A lead the source is less sure of than this waits in Suggested for review."
          }
        />
        {source.configFields.map((f) => (
          <ConfigInput
            key={f.name}
            field={f}
            value={formValue(f, source.config)}
            error={errors[`config.${f.name}`]}
          />
        ))}
        {errors._form && <p className="text-danger text-sm">{errors._form}</p>}
        <div className="pt-3">
          <AppButton type="submit" loading={saving}>
            Save settings
          </AppButton>
        </div>
      </form>
    </section>
  );
}

/** One setting drawn from the source's config schema. */
function ConfigInput({
  field,
  value,
  error,
}: {
  field: ConfigField;
  value: string | boolean;
  error?: string;
}) {
  const name = `config.${field.name}`;
  const id = `cfg-${field.name}`;
  const hint = field.description ?? (field.kind === "list" ? "One per line." : null);
  if (field.kind === "boolean") {
    return (
      <label className="flex items-center gap-2.5 pt-3 text-sm font-semibold">
        <input type="checkbox" name={name} defaultChecked={value === true} />
        {field.label}
      </label>
    );
  }
  const base = cn(
    "bg-soft focus:border-ink focus:bg-card border-[1.5px] border-transparent px-[18px] text-[15px] outline-none",
    error && "border-danger",
  );
  return (
    <label htmlFor={id} className="flex flex-col gap-1.5 pt-3">
      <span className={cn("text-[13px] font-semibold", error && "text-danger")}>
        {field.label}
        {!field.required && " (optional)"}
      </span>
      {field.kind === "list" ? (
        <textarea
          id={id}
          name={name}
          rows={4}
          defaultValue={String(value)}
          aria-invalid={!!error}
          className={cn(base, "rounded-[22px] py-3")}
        />
      ) : field.kind === "select" ? (
        <select
          id={id}
          name={name}
          defaultValue={String(value)}
          aria-invalid={!!error}
          className={cn(base, "h-[50px] rounded-full")}
        >
          {!field.required && <option value="">Not set</option>}
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          name={name}
          inputMode={field.kind === "number" ? "decimal" : undefined}
          defaultValue={String(value)}
          aria-invalid={!!error}
          className={cn(base, "h-[50px] rounded-full")}
        />
      )}
      {hint && !error && <span className="text-mute pl-1 text-xs">{hint}</span>}
      {error && <span className="text-danger pl-1 text-xs">{error}</span>}
    </label>
  );
}

/** Runs the source now and shows what the run did. */
function RunNow({ source }: { source: LeadSourceAdminRow }) {
  const router = useRouter();
  const [running, start] = useTransition();
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  function runNow() {
    start(async () => {
      const res = await runLeadSourceNowAction(source.key);
      if (!res.ok) {
        setFailed(true);
        setResult(res.error.message);
        return;
      }
      const r = res.data;
      setFailed(r.status === "FAILED");
      setResult(
        r.status === "SKIPPED"
          ? `Not run: ${r.error ?? "this source cannot run now."}`
          : r.status === "FAILED"
            ? `The run failed: ${r.error ?? "unknown error"}`
            : `Run finished: ${r.fetched} found. ${countsText(r)}.`,
      );
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="source-run" className="flex flex-col gap-2">
      <h3 id="source-run" className="text-sm font-semibold">
        Run now
      </h3>
      <div className="flex flex-wrap items-center gap-3">
        <AppButton variant="secondary" icon={Play} loading={running} onClick={runNow}>
          {running ? "Running…" : "Run now"}
        </AppButton>
        {source.mode === "webhook" && (
          <span className="text-mute text-xs">
            Its leads arrive by webhook; a run has nothing to fetch.
          </span>
        )}
      </div>
      {result && (
        <p
          role={failed ? "alert" : "status"}
          data-run-result
          className={cn(
            "rounded-2xl px-4 py-3 text-sm",
            failed ? "bg-danger/10 text-danger" : "bg-soft",
          )}
        >
          {result}
        </p>
      )}
    </section>
  );
}

const RUN_STATUS_LABEL: Record<SourceRunRow["status"], string> = {
  RUNNING: "Running",
  OK: "Done",
  FAILED: "Failed",
  SKIPPED: "Not run",
};

function RunHistory({ runs }: { runs: SourceRunRow[] | "error" | null }) {
  const router = useRouter();
  return (
    <section aria-labelledby="source-history" className="flex flex-col gap-2">
      <h3 id="source-history" className="text-sm font-semibold">
        Run history
      </h3>
      {runs === "error" ? (
        <ErrorState title="The run history didn't load" onRetry={() => router.refresh()} />
      ) : !runs || runs.length === 0 ? (
        <p className="text-mute text-sm">No runs yet.</p>
      ) : (
        <ol aria-label="Runs" className="flex flex-col gap-1.5">
          {runs.map((r) => (
            <li key={r.id} className="bg-soft rounded-2xl px-4 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold">
                  <When at={r.startedAt} />
                </span>
                <Pill
                  className={cn(
                    r.status === "FAILED" && "border-danger text-danger bg-transparent",
                  )}
                >
                  {RUN_STATUS_LABEL[r.status]}
                </Pill>
                <span className="text-mute text-xs">
                  {r.triggeredBy ? `by ${r.triggeredBy}` : "on schedule"}
                </span>
              </div>
              <p className="text-mute mt-1 text-xs">
                {countsText(r)} · {r.searches} searches, {r.fetches} fetches, {r.aiCalls} AI calls
              </p>
              {r.error && (
                <p
                  className={cn(
                    "mt-1 text-xs break-words",
                    r.status === "FAILED" ? "text-danger" : "text-mute",
                  )}
                >
                  {r.error}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The provider accounts sources receive through, with their state and the action to fix it. */
function Connections({ view }: { view: LeadSourcesView }) {
  const used = new Set(view.sources.map((s) => s.provider).filter(Boolean));
  return (
    <section
      aria-labelledby="channel-accounts"
      className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
    >
      <h2 id="channel-accounts" className="text-lg font-semibold">
        Channel accounts
      </h2>
      <p className="text-mute text-sm">
        The accounts your message and ad sources receive leads through. Disconnecting one stops its
        sources and removes its access.
      </p>
      <ul className="flex flex-col gap-2">
        {PROVIDERS.filter((p) => used.has(p)).map((p) => (
          <li key={p}>
            <ProviderRow
              provider={p}
              connections={view.connections.filter((c) => c.provider === p)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProviderRow({
  provider,
  connections,
}: {
  provider: ChannelProvider;
  connections: ChannelConnectionRow[];
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [comingSoon, setComingSoon] = useState(false);
  const [removing, setRemoving] = useState<ChannelConnectionRow | null>(null);
  const live = connections.filter((c) => c.status !== "DISCONNECTED");
  const state: ConnectionStatus | "NONE" =
    live.find((c) => c.status === "NEEDS_ATTENTION")?.status ??
    live[0]?.status ??
    connections[0]?.status ??
    "NONE";

  function connect() {
    start(async () => {
      const res = await connectChannel(provider);
      if (res.ok) {
        if (res.redirectUrl) window.location.assign(res.redirectUrl);
        else {
          notify.success(`${PROVIDER_LABEL[provider]} connected`);
          router.refresh();
        }
      } else if (res.comingSoon) {
        setComingSoon(true);
        notify.info(`Connecting a ${PROVIDER_LABEL[provider]} is coming soon`);
      } else notify.error(res.message);
    });
  }

  function disconnect(c: ChannelConnectionRow) {
    start(async () => {
      const res = await disconnectChannel(c.id);
      setRemoving(null);
      if (res.ok) {
        notify.success(`${PROVIDER_LABEL[provider]} disconnected`);
        router.refresh();
      } else if (res.comingSoon) {
        setComingSoon(true);
        notify.info("Disconnecting is coming soon");
      } else notify.error(res.message);
    });
  }

  return (
    <div className="border-line flex flex-wrap items-center gap-2 rounded-2xl border px-4 py-3 text-sm">
      <span className="mr-auto min-w-0">
        <span className="block font-semibold">{PROVIDER_LABEL[provider]}</span>
        <span className="text-mute block truncate text-xs">
          {live.length
            ? live.map((c) => c.label ?? c.externalAccountId).join(", ")
            : comingSoon
              ? "Connecting this account is coming soon."
              : "No account connected."}
        </span>
      </span>
      <Pill
        strong={state === "CONNECTED"}
        className={cn(state === "NEEDS_ATTENTION" && "border-danger text-danger bg-transparent")}
      >
        {CONNECTION_LABEL[state]}
      </Pill>
      {state === "NEEDS_ATTENTION" ? (
        <AppButton size="sm" icon={Plug} loading={busy} onClick={connect}>
          Reconnect
        </AppButton>
      ) : live.length ? (
        <AppButton
          size="sm"
          variant="destructive"
          icon={Unplug}
          disabled={busy}
          onClick={() => setRemoving(live[0]!)}
        >
          Disconnect
        </AppButton>
      ) : (
        <AppButton size="sm" variant="secondary" icon={Plug} loading={busy} onClick={connect}>
          Connect
        </AppButton>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Disconnect ${PROVIDER_LABEL[provider]}?`}
        description="Its sources stop bringing in leads and its access is removed. You can connect it again later."
        actionLabel="Disconnect"
        busyLabel="Disconnecting…"
        destructive
        icon={Unplug}
        busy={busy}
        onConfirm={() => removing && disconnect(removing)}
      />
    </div>
  );
}
