"use client";

import { useMemo, useState, useTransition } from "react";
import { Ban, MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit, useOpenParam } from "@/components/shared/docked-drawer";
import { FilterBar } from "@/components/shared/filter-bar";
import { EmptyState, ErrorState, NoResults } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { consoleCommandAction } from "@/modules/platform/actions";
import {
  CONSOLE_STATUSES,
  CONSOLE_STATUS_LABEL,
  filterOrganisations,
  type ConsoleStatus,
} from "@/modules/platform/service";

/** One organisation as the table shows it. Plain values only: dates are already written out. */
export type ConsoleRow = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  planName: string;
  status: string;
  /** The status as the console shows and filters it. */
  statusKey: ConsoleStatus;
  access: string;
  trialEnds: string | null;
  /** For the trial week, soonest first. */
  trialEndsAtMs: number | null;
  /** A running trial that ends within the next seven days. */
  trialEndsThisWeek: boolean;
  /** "3 days left", for a trial that ends this week. */
  trialLeft: string | null;
  /** The end of the last paid month (E12-10), written out; null when nothing has been paid. */
  paidUntil: string | null;
  activeMembers: number;
  seats: number | null;
  created: string;
  actions: string[];
  /** Looks like a test ("test" as a word of its own in its name or slug): hidden unless asked. */
  test: boolean;
};

const PLAN_OPTIONS = [
  { value: "STARTER", label: "Starter" },
  { value: "GROWTH", label: "Growth" },
  { value: "ENTERPRISE", label: "Enterprise" },
];
const EXTEND_OPTIONS = [7, 14, 30];

function StatusPill({ row }: { row: ConsoleRow }) {
  return (
    <Pill
      strong={row.status === "SUSPENDED"}
      className={cn(row.access === "READ_ONLY" && "border-ink")}
    >
      {CONSOLE_STATUS_LABEL[row.statusKey]}
    </Pill>
  );
}

function trialText(row: ConsoleRow): string {
  if (row.status === "ACTIVE") return "-";
  if (!row.trialEnds) return "No end date";
  return row.trialEnds;
}

type Command = { action: string; days?: number; plan?: string };

/** Runs one console command (the same audited command as the drawer's), then says how it went. */
function useConsoleCommand() {
  const router = useRouter();
  const [busy, start] = useTransition();
  function run(id: string, command: Command, done: string, after?: () => void) {
    start(async () => {
      const res = await consoleCommandAction(id, command);
      if (res.ok) {
        notify.success(done);
        router.refresh();
      } else {
        notify.error(res.error.message);
      }
      after?.();
    });
  }
  return { busy, run };
}

const MENU_ITEM = "focus:bg-soft rounded-2xl px-3 py-2.5 text-sm font-medium";
const MENU_LABEL = "text-mute px-3 pt-2 pb-1 text-xs font-semibold";

/**
 * Page review: a row's own actions (open, extend the trial, change the plan, suspend or
 * reactivate), offered only where they apply. On a phone the row opens the drawer instead.
 */
function RowActions({
  row,
  busy,
  onOpen,
  onRun,
  onSuspend,
}: {
  row: ConsoleRow;
  busy: boolean;
  onOpen: () => void;
  onRun: (command: Command, done: string) => void;
  onSuspend: () => void;
}) {
  const can = (action: string) => row.actions.includes(action);
  return (
    <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${row.name}`}
          disabled={busy}
          className="hover:bg-card grid size-8 place-items-center rounded-full transition-colors disabled:opacity-40"
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="bg-card text-ink w-60 rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
        >
          <DropdownMenuItem onSelect={onOpen} className={MENU_ITEM}>
            Open
          </DropdownMenuItem>
          {can("extendTrial") && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className={MENU_LABEL}>Extend the trial</DropdownMenuLabel>
              {EXTEND_OPTIONS.map((days) => (
                <DropdownMenuItem
                  key={days}
                  aria-label={`Extend the trial by ${days} days`}
                  onSelect={() =>
                    onRun(
                      { action: "extendTrial", days },
                      `Trial of ${row.name} extended by ${days} days`,
                    )
                  }
                  className={MENU_ITEM}
                >
                  {`By ${days} days`}
                </DropdownMenuItem>
              ))}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className={MENU_LABEL}>Plan</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={row.plan}
            onValueChange={(plan) =>
              plan !== row.plan &&
              onRun(
                { action: "changePlan", plan },
                `${row.name} moved to ${PLAN_OPTIONS.find((p) => p.value === plan)?.label ?? plan}`,
              )
            }
          >
            {PLAN_OPTIONS.map((p) => (
              <DropdownMenuRadioItem key={p.value} value={p.value} className={MENU_ITEM}>
                {p.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {(can("reactivate") || can("suspend")) && <DropdownMenuSeparator />}
          {can("reactivate") && (
            <DropdownMenuItem
              onSelect={() => onRun({ action: "reactivate" }, `${row.name} reactivated`)}
              className={MENU_ITEM}
            >
              Reactivate
            </DropdownMenuItem>
          )}
          {can("suspend") && (
            <DropdownMenuItem
              onSelect={onSuspend}
              className={cn(MENU_ITEM, "text-danger focus:text-danger")}
            >
              Suspend
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

const BASE_COLUMNS: Column<ConsoleRow>[] = [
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
  {
    key: "trial",
    header: "Trial ends",
    lowPriority: true,
    cell: (o) => (
      <span className="leading-tight">
        {trialText(o)}
        {o.trialLeft && (
          <span data-trial-left className="text-mute block text-xs">
            {o.trialLeft}
          </span>
        )}
      </span>
    ),
  },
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

const FILTER_GROUPS = [
  {
    key: "status",
    label: "Status",
    options: CONSOLE_STATUSES.map((s) => ({ value: s, label: CONSOLE_STATUS_LABEL[s] })),
  },
  { key: "plan", label: "Plan", options: PLAN_OPTIONS },
];

/**
 * The console's list of organisations, with the detail modal that holds the commands. Page
 * review: filters by status and plan, a "Trial ends this week" view, test organisations hidden
 * unless asked for, and each row's own actions.
 */
export function OrganisationsTable({ rows }: { rows: ConsoleRow[] | "error" }) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenParam();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [trialWeek, setTrialWeek] = useState(false);
  const [showTests, setShowTests] = useState(false);
  const [suspending, setSuspending] = useState<ConsoleRow | null>(null);
  const { busy, run } = useConsoleCommand();

  const all = useMemo(() => (rows === "error" ? [] : rows), [rows]);
  const shown = useMemo(
    () =>
      filterOrganisations(all, {
        q: query,
        statuses: (selected.status ?? []) as ConsoleStatus[],
        plans: selected.plan ?? [],
        trialWeek,
        showTests,
      }),
    [all, query, selected, trialWeek, showTests],
  );

  if (rows === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the organisations" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = rows.find((o) => o.id === openId) ?? null;
  const tests = rows.filter((o) => o.test).length;
  const weekCount = rows.filter((o) => o.trialEndsThisWeek && (showTests || !o.test)).length;
  const filtered = !!query.trim() || Object.values(selected).some((v) => v.length > 0);
  const columns: Column<ConsoleRow>[] = [
    ...BASE_COLUMNS,
    {
      key: "menu",
      header: "",
      hideOnPhone: true,
      className: "w-px text-right",
      cell: (o) => (
        <RowActions
          row={o}
          busy={busy}
          onOpen={() => setOpenId(o.id)}
          onRun={(command, done) => run(o.id, command, done)}
          onSuspend={() => setSuspending(o)}
        />
      ),
    },
  ];
  const views: [boolean, string][] = [
    [false, "All"],
    [true, `Trial ends this week${weekCount ? ` · ${weekCount}` : ""}`],
  ];

  return (
    <DockedSplit>
      <section className="bg-card rounded-card flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-[26px]">
        {rows.length === 0 ? (
          <EmptyState
            title="No organisations yet"
            text="The first company to sign up will appear here."
            actions={null}
          />
        ) : (
          <>
            <FilterBar
              searchLabel="Search organisations"
              searchPlaceholder="Search by name or slug"
              search={query}
              onSearchChange={setQuery}
              groups={FILTER_GROUPS}
              selected={selected}
              onSelectedChange={(key, values) => setSelected((cur) => ({ ...cur, [key]: values }))}
              shown={shown.length}
              total={rows.length}
              onClearAll={() => {
                setQuery("");
                setSelected({});
                setTrialWeek(false);
              }}
              leading={
                <nav aria-label="Organisation views" className="bg-soft flex rounded-full p-1">
                  {views.map(([week, label]) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={trialWeek === week}
                      onClick={() => setTrialWeek(week)}
                      className={cn(
                        "h-9 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap transition-colors",
                        trialWeek === week ? "bg-ink text-shell" : "hover:bg-line",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </nav>
              }
            >
              {tests > 0 && (
                <label className="flex h-10 items-center gap-2 px-1 text-[13px]">
                  <Switch
                    checked={showTests}
                    onCheckedChange={setShowTests}
                    aria-describedby="console-test-rule"
                  />
                  {`Show ${tests} test ${tests === 1 ? "organisation" : "organisations"}`}
                  <span id="console-test-rule" className="sr-only">
                    Test organisations have the word test in their name or slug.
                  </span>
                </label>
              )}
            </FilterBar>
            {shown.length === 0 ? (
              <NoResults
                title={
                  trialWeek && !filtered ? "No trial ends this week" : "No organisation matches"
                }
                text={
                  trialWeek && !filtered
                    ? "Every running trial has more than seven days to go."
                    : query.trim()
                      ? `Nothing has "${query.trim()}" in its name or slug${showTests || !tests ? "" : ", among the organisations that are not tests"}.`
                      : "No organisation has this status and plan."
                }
                onClear={() => {
                  setQuery("");
                  setSelected({});
                  setTrialWeek(false);
                }}
              />
            ) : (
              <DataTable
                label="Organisations"
                rows={shown}
                columns={columns}
                getRowId={(o) => o.id}
                openId={openId}
                onRowClick={(o) => setOpenId(o.id)}
              />
            )}
          </>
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
      <ConfirmDialog
        open={!!suspending}
        onOpenChange={(open) => !open && setSuspending(null)}
        title={`Suspend ${suspending?.name ?? "this organisation"}?`}
        description="Nobody will be able to open it, and its API keys, webhooks and enquiry form will be refused. Its data is kept, and you can reactivate it at any time."
        actionLabel="Suspend"
        busyLabel="Suspending"
        destructive
        icon={Ban}
        busy={busy}
        onConfirm={() =>
          suspending &&
          run(suspending.id, { action: "suspend" }, `${suspending.name} suspended`, () =>
            setSuspending(null),
          )
        }
      />
    </DockedSplit>
  );
}

function OrganisationPanel({ row }: { row: ConsoleRow }) {
  const [confirm, setConfirm] = useState<"suspend" | "endTrial" | null>(null);
  const can = (action: string) => row.actions.includes(action);
  const command = useConsoleCommand();
  const busy = command.busy;
  const run = (c: Command, done: string) => command.run(row.id, c, done, () => setConfirm(null));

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
