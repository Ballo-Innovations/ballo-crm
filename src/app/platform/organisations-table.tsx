"use client";

import { useMemo, useState, useTransition } from "react";
import { Ban, Search } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit, useOpenParam } from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState, NoResults } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { consoleCommandAction } from "@/modules/platform/actions";

/** One organisation as the table shows it. Plain values only: dates are already written out. */
export type ConsoleRow = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  planName: string;
  status: string;
  access: string;
  trialEnds: string | null;
  /** The end of the last paid month (E12-10), written out; null when nothing has been paid. */
  paidUntil: string | null;
  activeMembers: number;
  seats: number | null;
  created: string;
  actions: string[];
};

const PLAN_OPTIONS = [
  { value: "STARTER", label: "Starter" },
  { value: "GROWTH", label: "Growth" },
  { value: "ENTERPRISE", label: "Enterprise" },
];
const EXTEND_OPTIONS = [7, 14, 30];

function statusLabel(row: ConsoleRow): string {
  if (row.status === "SUSPENDED") return "Suspended";
  if (row.status === "ACTIVE") return row.access === "READ_ONLY" ? "Payment overdue" : "Active";
  return row.access === "READ_ONLY" ? "Trial ended" : "Trialing";
}

function StatusPill({ row }: { row: ConsoleRow }) {
  const label = statusLabel(row);
  return (
    <Pill
      strong={row.status === "SUSPENDED"}
      className={cn(row.access === "READ_ONLY" && "border-ink")}
    >
      {label}
    </Pill>
  );
}

function trialText(row: ConsoleRow): string {
  if (row.status === "ACTIVE") return "-";
  if (!row.trialEnds) return "No end date";
  return row.trialEnds;
}

const COLUMNS: Column<ConsoleRow>[] = [
  {
    key: "name",
    header: "Organisation",
    cell: (o) => (
      <span className="min-w-0 leading-tight">
        <span data-org-name className="block truncate">
          {o.name}
        </span>
        <span className="text-mute block truncate text-xs font-normal">{o.slug}</span>
      </span>
    ),
  },
  { key: "plan", header: "Plan", cell: (o) => o.planName },
  { key: "status", header: "Status", cell: (o) => <StatusPill row={o} /> },
  { key: "trial", header: "Trial ends", lowPriority: true, cell: trialText },
  { key: "paid", header: "Paid until", lowPriority: true, cell: (o) => o.paidUntil ?? "-" },
  {
    key: "members",
    header: "Active members",
    numeric: true,
    lowPriority: true,
    cell: (o) => (o.seats === null ? String(o.activeMembers) : `${o.activeMembers} of ${o.seats}`),
  },
  { key: "created", header: "Created", lowPriority: true, cell: (o) => o.created },
];

/** The console's list of organisations, with the detail modal that holds the commands. */
export function OrganisationsTable({ rows }: { rows: ConsoleRow[] | "error" }) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenParam();
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    if (rows === "error") return [];
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((o) => o.name.toLowerCase().includes(q) || o.slug.includes(q));
  }, [rows, query]);

  if (rows === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the organisations" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = rows.find((o) => o.id === openId) ?? null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        <label className="bg-soft mb-4 flex h-11 items-center gap-2.5 rounded-full px-4 md:max-w-[360px]">
          <Search aria-hidden className="text-mute size-4 shrink-0" />
          <span className="sr-only">Search organisations</span>
          <input
            type="text"
            inputMode="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or slug"
            className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-[15px] outline-none"
          />
        </label>
        {rows.length === 0 ? (
          <EmptyState
            title="No organisations yet"
            text="The first company to sign up will appear here."
            actions={null}
          />
        ) : shown.length === 0 ? (
          <NoResults
            title="No organisation matches"
            text={`Nothing has "${query.trim()}" in its name or slug.`}
            onClear={() => setQuery("")}
          />
        ) : (
          <DataTable
            label="Organisations"
            rows={shown}
            columns={COLUMNS}
            getRowId={(o) => o.id}
            openId={openId}
            onRowClick={(o) => setOpenId(o.id)}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={current?.name ?? "Organisation"}
        subtitle={current?.slug}
      >
        {current ? (
          <OrganisationPanel key={current.id} row={current} />
        ) : (
          openId && (
            <EmptyState
              title="Organisation not available"
              text="It may have been removed."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

type Command = { action: string; days?: number; plan?: string };

function OrganisationPanel({ row }: { row: ConsoleRow }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [confirm, setConfirm] = useState<"suspend" | "endTrial" | null>(null);
  const can = (action: string) => row.actions.includes(action);

  function run(command: Command, done: string) {
    start(async () => {
      const res = await consoleCommandAction(row.id, command);
      if (res.ok) {
        notify.success(done);
        router.refresh();
      } else {
        notify.error(res.error.message);
      }
      setConfirm(null);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 text-sm">
        <div>
          <dt className="text-mute text-xs">Status</dt>
          <dd className="mt-1" data-testid="org-status">
            <StatusPill row={row} />
          </dd>
        </div>
        <div>
          <dt className="text-mute text-xs">Plan</dt>
          <dd className="mt-1" data-testid="org-plan">
            {row.planName}
          </dd>
        </div>
        <div>
          <dt className="text-mute text-xs">Trial ends</dt>
          <dd className="mt-1" data-testid="org-trial">
            {trialText(row)}
          </dd>
        </div>
        <div>
          <dt className="text-mute text-xs">Paid until</dt>
          <dd className="mt-1" data-testid="org-paid-until">
            {row.paidUntil ?? "-"}
          </dd>
        </div>
        <div>
          <dt className="text-mute text-xs">Active members</dt>
          <dd className="mt-1">
            {row.seats === null ? row.activeMembers : `${row.activeMembers} of ${row.seats}`}
          </dd>
        </div>
        <div>
          <dt className="text-mute text-xs">Created</dt>
          <dd className="mt-1">{row.created}</dd>
        </div>
      </dl>

      <p className="text-mute text-sm" data-testid="org-explainer">
        {row.status === "SUSPENDED"
          ? "Suspended: nobody can open it, and its API keys, webhooks and enquiry form are refused."
          : row.access === "READ_ONLY"
            ? row.status === "ACTIVE"
              ? "Its paid month ran out without a renewal, so it is read-only until it pays: members can read and export, nothing can be changed. Activating it clears the paid month."
              : "Its trial has ended, so it is read-only: members can read and export, nothing can be changed."
            : row.status === "ACTIVE"
              ? row.paidUntil
                ? `Active: paid until ${row.paidUntil}, then read-only after a short grace period unless it renews.`
                : "Active: full use, with no trial date to run out."
              : "On its free trial: full use until the trial ends."}
      </p>

      <fieldset disabled={busy} className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-semibold">Plan</legend>
        <div role="radiogroup" aria-label="Plan" className="flex flex-wrap gap-1.5">
          {PLAN_OPTIONS.map((p) => (
            <button
              key={p.value}
              type="button"
              role="radio"
              aria-checked={row.plan === p.value}
              onClick={() =>
                row.plan !== p.value &&
                run({ action: "changePlan", plan: p.value }, `Plan changed to ${p.label}`)
              }
              className={cn(
                "rounded-full border px-3.5 py-2 text-[13px] transition-colors disabled:opacity-50",
                row.plan === p.value
                  ? "bg-ink text-shell border-ink"
                  : "bg-soft border-line hover:border-ink",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </fieldset>

      {can("extendTrial") && (
        <fieldset disabled={busy} className="flex flex-col gap-2">
          <legend className="mb-2 text-[13px] font-semibold">Trial</legend>
          <div className="flex flex-wrap gap-1.5">
            {EXTEND_OPTIONS.map((days) => (
              <AppButton
                key={days}
                variant="tertiary"
                size="sm"
                onClick={() =>
                  run({ action: "extendTrial", days }, `Trial extended by ${days} days`)
                }
              >
                Extend {days} days
              </AppButton>
            ))}
            {can("endTrial") && (
              <AppButton variant="tertiary" size="sm" onClick={() => setConfirm("endTrial")}>
                End trial now
              </AppButton>
            )}
          </div>
        </fieldset>
      )}

      <div className="flex flex-wrap gap-2.5">
        {can("activate") && (
          <AppButton loading={busy} onClick={() => run({ action: "activate" }, "Set to active")}>
            Set active
          </AppButton>
        )}
        {can("reactivate") && (
          <AppButton
            loading={busy}
            onClick={() => run({ action: "reactivate" }, "Organisation reactivated")}
          >
            Reactivate
          </AppButton>
        )}
        {can("suspend") && (
          <AppButton
            variant="destructive"
            icon={Ban}
            disabled={busy}
            onClick={() => setConfirm("suspend")}
          >
            Suspend
          </AppButton>
        )}
      </div>
      {!can("suspend") && row.status !== "SUSPENDED" && (
        <p className="text-mute text-sm">
          This is BalloCRM&apos;s own organisation, so it cannot be suspended.
        </p>
      )}

      <ConfirmDialog
        open={confirm === "suspend"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`Suspend ${row.name}?`}
        description="Nobody will be able to open it, and its API keys, webhooks and enquiry form will be refused. Its data is kept, and you can reactivate it at any time."
        actionLabel="Suspend"
        busyLabel="Suspending"
        destructive
        icon={Ban}
        busy={busy}
        onConfirm={() => run({ action: "suspend" }, "Organisation suspended")}
      />
      <ConfirmDialog
        open={confirm === "endTrial"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`End the trial of ${row.name} now?`}
        description="It becomes read-only at once: members can still read and export, but nothing can be changed until it is set active or the trial is extended."
        actionLabel="End trial"
        busyLabel="Ending"
        busy={busy}
        onConfirm={() => run({ action: "endTrial" }, "Trial ended")}
      />
    </div>
  );
}
