"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Columns3,
  Globe,
  List as ListIcon,
  Plus,
} from "lucide-react";

import { CallListButton } from "@/components/calls/call-dialog";
import {
  CustomColumnsPicker,
  customFilterGroups,
  customSelected,
  nextCustomFilter,
} from "@/components/customfields/custom-list";
import { useCustomFields } from "@/components/customfields/custom-fields-provider";
import { useOrganisationFieldWord, useWord } from "@/components/industry/industry-provider";
import { useSectors } from "@/components/sectors/sectors-provider";
import { AppButton } from "@/components/shared/app-button";
import { DockedSplit } from "@/components/shared/docked-drawer";
import { ExportCsvButton } from "@/components/shared/export-csv-button";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import { EmptyState, ErrorState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { ViewSwitch } from "@/components/shared/view-switch";
import { cn } from "@/lib/utils";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import {
  leadListToQuery,
  leadPageSort,
  leadTabOf,
  leadTabStatuses,
  shortDuration,
} from "@/modules/pipeline/service";
import { sectorFilterOptions } from "@/modules/sectors/service";
import {
  LEAD_CHANNELS,
  LEAD_STATUS_LABEL,
  LEAD_TABS,
  WORKED_LEAD_STATUSES,
  type LeadBoardResult,
  type LeadListParams,
  type LeadListResult,
  type LeadListSummary,
  type LeadOwnerFilter,
  type LeadReplyFacts,
  type LeadSort,
  type LeadTab,
} from "@/modules/pipeline/types";

import { ImportLeadsDialog } from "./import-leads-dialog";
import { ActionMenu, useNow, usePhone, type Viewer } from "./lead-bits";
import { LeadDrawer, type LeadState } from "./lead-modal";
import { RespondList } from "./respond-list";
import { StatusBoard } from "./status-board";

export type { LeadState };
export type LeadsLayout = "list" | "board";

const LAYOUTS = [
  { key: "list", label: "List", icon: ListIcon },
  { key: "board", label: "Board", icon: Columns3 },
] as const;

const TAB_LABEL: Record<LeadTab, string> = {
  ALL: "All",
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  NURTURE: "Nurture",
  CLOSED: "Closed",
};

type SortOption = { key: LeadSort; label: string; hint: string };
const SORTS: Record<LeadSort, SortOption> = {
  reply: { key: "reply", label: "Reply first", hint: "New ones by reply-by time, then newest" },
  fit: { key: "fit", label: "Best fit", hint: "Highest fit score first" },
  newest: { key: "newest", label: "Newest", hint: "Most recent first" },
  revisit: { key: "revisit", label: "Soonest revisit", hint: "Who comes back first" },
  "-revisit": { key: "-revisit", label: "Latest revisit", hint: "Who comes back last" },
};

/**
 * The leads page's list and board (E1-01; page review of 16 Dec 2026). List ("Respond first")
 * puts the lead you owe a reply first; Board shows the open statuses as columns. Everything the
 * user picks lives in the URL: the tab and filters, `?layout=board`, `?open=<id>` for a lead.
 */
export function LeadsList({
  layout,
  params,
  result,
  board,
  summary,
  openId,
  lead,
  canCreate,
  canEdit,
  canChange,
  canMessage,
  reviews,
  viewer,
  accounts,
  owners,
  teamId,
  serverNow,
  fill = null,
}: {
  layout: LeadsLayout;
  params: LeadListParams;
  /** The list's page (list layout), or "error" when it did not load. */
  result: LeadListResult | "error" | null;
  /** The columns (board layout), or "error". */
  board: LeadBoardResult | "error" | null;
  /** Tab counts, the unassigned count and the reply strip; null when they did not load. */
  summary: LeadListSummary | null;
  openId: string | null;
  lead: LeadState;
  canCreate: boolean;
  /** May edit the lead open in the drawer. */
  canEdit: boolean;
  /** May change leads at all (records.edit): quick changes, the bulk bar, dragging. */
  canChange: boolean;
  /** May message leads and add them to sequences. */
  canMessage: boolean;
  /** May use the review queue (its rejected suggestions sit behind Closed on the board). */
  reviews: boolean;
  viewer: Viewer;
  accounts: { id: string; name: string }[];
  /** People a manager or admin may hand leads to; empty for a rep. */
  owners: { id: string; name: string }[];
  teamId: string | null;
  /** The server's clock when the page was made, for the reply-by countdowns. */
  serverNow: number;
  /** Values from Brutus's confirm card for the new-lead form (E5-13). */
  fill?: Record<string, string> | null;
}) {
  const w = useWord();
  const orgWord = useOrganisationFieldWord();
  const router = useRouter();
  const pathname = usePathname();
  const phone = usePhone();
  const now = useNow(serverNow);
  const { options: sectors } = useSectors();
  const cfDefs = useCustomFields("LEAD");
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);
  const [layoutView, setLayoutView] = useOptimistic(layout);
  const [convertId, setConvertId] = useState<string | null>(null);
  const one = w("lead", { lower: true });
  const many = w("lead", { plural: true, lower: true });

  function href(list: LeadListParams, open: string | null, to: LeadsLayout) {
    const query = leadListToQuery(list);
    // The team picker's choice and the layout are not list filters; keep them across changes.
    if (teamId) query.team = teamId;
    if (to === "board") query.layout = "board";
    if (open) query.open = open;
    const qs = new URLSearchParams(query).toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  // The latest list and drawer the user asked for, updated at once. Closing the drawer and
  // changing a filter are separate navigations; each must build on the other's newest value,
  // not on a render that is about to be replaced, or one undoes the other.
  const latest = useRef({ view: params, open: openId, layout });
  const seen = useRef({ params, openId, layout });
  if (
    seen.current.params !== params ||
    seen.current.openId !== openId ||
    seen.current.layout !== layout
  ) {
    seen.current = { params, openId, layout };
    latest.current = { view: params, open: openId, layout };
  }
  function go(
    next: Partial<LeadListParams>,
    opts: { keepPage?: boolean; layout?: LeadsLayout } = {},
  ) {
    const base = latest.current.view;
    const to = opts.layout ?? latest.current.layout;
    const merged = { ...base, ...next, page: opts.keepPage ? (next.page ?? base.page) : 1 };
    latest.current = { ...latest.current, view: merged, layout: to };
    const url = href(merged, latest.current.open, to);
    startTransition(() => {
      setView(merged);
      setLayoutView(to);
      router.replace(url, { scroll: false });
    });
  }
  function setOpen(id: string | null) {
    // A second click on the record that is already opening must not start the navigation
    // again: on a slow server each restart cancels the one in flight and the drawer never opens.
    if (id !== null && id === latest.current.open) return;
    if (id === null) setConvertId(null);
    latest.current = { ...latest.current, open: id };
    const url = href(latest.current.view, id, latest.current.layout);
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }

  const tab = leadTabOf(view.status);
  const sort = leadPageSort(view);
  const sorts =
    tab === "NURTURE"
      ? [SORTS.revisit, SORTS["-revisit"], SORTS.fit, SORTS.newest]
      : [SORTS.reply, SORTS.fit, SORTS.newest];
  const filtered =
    !!view.q ||
    view.sector.length > 0 ||
    (view.channel?.length ?? 0) > 0 ||
    !!view.owner ||
    Object.keys(view.cf ?? {}).length > 0;
  const clearFilters = () =>
    go({ q: "", sector: [], channel: [], owner: undefined, cf: undefined, sort: undefined });
  const showAll = () =>
    go({
      q: "",
      status: [],
      sector: [],
      channel: [],
      owner: undefined,
      cf: undefined,
      sort: undefined,
    });

  // Old links may filter on a mix of statuses no tab shows: then the status filter stays a chip.
  const groups: FilterGroup[] = [
    ...(tab === null
      ? [
          {
            key: "status",
            label: "Status",
            options: WORKED_LEAD_STATUSES.map((v) => ({ value: v, label: LEAD_STATUS_LABEL[v] })),
          },
        ]
      : []),
    { key: "sector", label: w("sector"), options: sectorFilterOptions(sectors) },
    {
      key: "channel",
      label: "Came in via",
      options: LEAD_CHANNELS.map((v) => ({ value: v, label: CHANNEL_LABEL[v] })),
    },
    ...customFilterGroups(cfDefs),
  ];

  const failed = layout === "list" ? result === "error" : board === "error";
  const list = result && result !== "error" ? result : null;
  const columns = board && board !== "error" ? board : null;
  const grandTotal = (layout === "list" ? list?.grandTotal : columns?.grandTotal) ?? 0;
  const shown =
    layout === "list"
      ? (list?.total ?? 0)
      : columns
        ? columns.columns.reduce((n, c) => n + c.total, 0) + columns.closed.total
        : 0;
  const loadingDrawer = drawerPending && openView !== openId;
  const nurture = tab === "NURTURE";

  const toolbar = (
    <div className="flex flex-wrap items-start gap-2">
      {/* Two deliberate rows (page review): the filters take the first row whole, so search,
          Filters and the owner pills stay together and the count ends the row; the sort,
          layout and actions follow on the second, at the right from a tablet up. */}
      <div className="min-w-0 basis-full">
        <FilterBar
          searchLabel={`Search ${many}`}
          searchPlaceholder={`Search ${orgWord.toLowerCase()}, contact or email`}
          search={view.q}
          onSearchChange={(q) => go({ q })}
          groups={groups}
          selected={{
            ...(tab === null ? { status: view.status } : {}),
            sector: view.sector,
            channel: view.channel ?? [],
            ...customSelected(view.cf),
          }}
          onSelectedChange={(key, values) => {
            const cf = nextCustomFilter(view.cf, key, values);
            go(cf ? { cf } : { [key]: values });
          }}
          shown={shown}
          total={grandTotal}
          onClearAll={clearFilters}
        >
          <OwnerSegment
            value={view.owner}
            unassigned={layout === "list" ? (summary?.unassigned ?? null) : null}
            onChange={(owner) => go({ owner })}
          />
          {layout === "list" && (
            <CustomColumnsPicker
              defs={cfDefs}
              selected={view.cols ?? []}
              onChange={(cols) => go({ cols }, { keepPage: true })}
            />
          )}
        </FilterBar>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:ml-auto sm:justify-end">
        {layout === "list" && (
          <ActionMenu
            title="Sort"
            items={sorts.map((o) => ({
              label: o.label,
              hint: o.hint,
              checked: o.key === sort,
              onSelect: () =>
                o.key !== sort &&
                go({ sort: o.key === leadPageSort({ status: view.status }) ? undefined : o.key }),
            }))}
            trigger={
              <button
                type="button"
                aria-label={`Sort: ${SORTS[sort].label}`}
                className="bg-soft hover:bg-line flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold"
              >
                <ArrowUpDown aria-hidden className="size-3.5" />
                {SORTS[sort].label}
              </button>
            }
          />
        )}
        <ViewSwitch
          options={LAYOUTS}
          value={layoutView}
          onChange={(to) => go({ status: [], sort: undefined }, { layout: to })}
          label="Layout"
          compact={phone}
        />
        <ExportCsvButton entity="leads" query={leadListToQuery(view)} iconOnly />
        <CallListButton
          source="leads"
          params={{ q: view.q, status: view.status }}
          iconOnly={phone}
        />
        {canCreate && <ImportLeadsDialog iconOnly={phone} />}
        {canCreate && (
          <AppButton variant="hero" icon={Plus} onClick={() => router.push("/leads?view=capture")}>
            {`Add ${one}`}
          </AppButton>
        )}
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (failed) {
    body = (
      <ErrorState
        title={`We could not load your ${many}`}
        text="This is usually a dropped connection. Nothing you saved is lost."
        onRetry={() => router.refresh()}
      />
    );
  } else if (grandTotal === 0) {
    body = (
      <EmptyState
        title={`No ${many} yet`}
        text={
          canCreate
            ? `New ${many} arrive here from your web form, WhatsApp, email and events. You can also add one by hand or import a list.`
            : `New ${many} arrive here from your web form, WhatsApp, email and events.`
        }
        actions={
          canCreate && (
            <>
              <AppButton icon={Globe} onClick={() => router.push("/leads?view=capture")}>
                {`Set up ${one} capture`}
              </AppButton>
              <ImportLeadsDialog />
            </>
          )
        }
      />
    );
  } else {
    const nothing = view.q ? (
      <NoResults
        title={`No ${many} match "${view.q}"`}
        text="Check the spelling, or search by a contact's name or email."
        onClear={() => go({ q: "" })}
      />
    ) : (
      <NoResults
        title="Nothing here"
        text={filtered || tab === null ? `No ${many} match these filters.` : tabEmpty(tab, many)}
        clearLabel={`Show all ${many}`}
        onClear={showAll}
      />
    );
    body = (
      <div className="flex flex-col gap-4">
        {layout === "list" && (
          <StatusTabs
            value={tab}
            counts={summary?.tabs ?? null}
            onChange={(t) => go({ status: leadTabStatuses(t), sort: undefined })}
          />
        )}
        {toolbar}
        {layout === "list" && nurture && (
          <p className="text-mute -mt-1 text-sm">
            Each one returns to the list on its revisit date, or as soon as the person writes back.
          </p>
        )}
        {layout === "list" && list && (
          <>
            <LoadingVeil loading={pending} label={`Loading ${many}`}>
              {list.total === 0 ? (
                nothing
              ) : (
                <RespondList
                  rows={list.rows}
                  now={now}
                  viewer={viewer}
                  owners={owners}
                  canEdit={canChange}
                  canMessage={canMessage}
                  openId={openView}
                  onOpen={setOpen}
                  cfDefs={cfDefs}
                  customCols={view.cols ?? []}
                />
              )}
            </LoadingVeil>
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              onPageChange={(page) => go({ page }, { keepPage: true })}
            />
          </>
        )}
        {layout === "board" && columns && filtered && shown === 0 && nothing}
      </div>
    );
  }

  return (
    <DockedSplit>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {layout === "list" && summary && grandTotal > 0 && (
          <ReplyStrip reply={summary.reply} one={one} many={many} onOpen={setOpen} />
        )}
        <section className="bg-card rounded-card min-w-0 p-4 md:p-[26px]">{body}</section>
        {layout === "board" && columns && grandTotal > 0 && !(filtered && shown === 0) && (
          <LoadingVeil loading={pending} label={`Loading ${many}`}>
            <StatusBoard
              board={columns}
              now={now}
              viewer={viewer}
              owners={owners}
              canEdit={canChange}
              reviews={reviews}
              openId={openView}
              onOpen={setOpen}
              onConvert={(id) => {
                setConvertId(id);
                setOpen(id);
              }}
              onShowList={(status) =>
                go(
                  {
                    status: status === "CLOSED" ? leadTabStatuses("CLOSED") : [status],
                    sort: undefined,
                  },
                  { layout: "list" },
                )
              }
            />
          </LoadingVeil>
        )}
      </div>

      <LeadDrawer
        openId={openView}
        lead={lead}
        loading={loadingDrawer}
        canEdit={canEdit}
        accounts={accounts}
        owners={owners}
        fill={fill}
        converting={convertId !== null && convertId === openView}
        onClose={() => setOpen(null)}
      />
    </DockedSplit>
  );
}

function tabEmpty(tab: LeadTab, many: string): string {
  switch (tab) {
    case "NEW":
      return `No new ${many} waiting.`;
    case "CONTACTED":
      return `No ${many} at Contacted.`;
    case "QUALIFIED":
      return `No qualified ${many} yet.`;
    case "NURTURE":
      return `No ${many} are being nurtured.`;
    case "CLOSED":
      return `No ${many} have been converted or disqualified yet.`;
    default:
      return `No open ${many} right now.`;
  }
}

/** All, New, Contacted, Qualified, Nurture, Closed, each with its count. */
function StatusTabs({
  value,
  counts,
  onChange,
}: {
  value: LeadTab | null;
  counts: Record<LeadTab, number> | null;
  onChange: (tab: LeadTab) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Status"
      className="-mx-1 flex [scrollbar-width:none] gap-1.5 overflow-x-auto px-1 pb-0.5"
    >
      {LEAD_TABS.map((t) => {
        const on = value === t;
        return (
          <button
            key={t}
            type="button"
            aria-pressed={on}
            onClick={() => !on && onChange(t)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
              on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {TAB_LABEL[t]}
            {counts && (
              <span className={cn("text-xs tabular-nums", on ? "opacity-70" : "text-mute")}>
                {counts[t]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Everyone, Mine, Unassigned (with how many are waiting for an owner). */
function OwnerSegment({
  value,
  unassigned,
  onChange,
}: {
  value: LeadOwnerFilter | undefined;
  unassigned: number | null;
  onChange: (owner: LeadOwnerFilter | undefined) => void;
}) {
  const options: [LeadOwnerFilter | undefined, string][] = [
    [undefined, "Everyone"],
    ["me", "Mine"],
    ["none", "Unassigned"],
  ];
  return (
    <div
      role="group"
      aria-label="Owner"
      className="bg-soft flex items-center gap-0.5 rounded-full p-1"
    >
      {options.map(([key, label]) => {
        const on = value === key;
        return (
          <button
            key={label}
            type="button"
            aria-pressed={on}
            onClick={() => !on && onChange(key)}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
              on
                ? "bg-card font-semibold shadow-[0_1px_3px_rgb(0_0_0/0.08)]"
                : "text-mute hover:text-ink",
            )}
          >
            {label}
            {key === "none" && unassigned ? (
              <span className="bg-ink text-shell rounded-full px-1.5 text-[11px] font-semibold tabular-nums">
                {unassigned}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The dark strip above the list: how many new leads are waiting for a first reply and how many
 * are late, the month's median first reply, and a button to the one to answer first.
 */
function ReplyStrip({
  reply,
  one,
  many,
  onOpen,
}: {
  reply: LeadReplyFacts;
  one: string;
  many: string;
  onOpen: (id: string) => void;
}) {
  const median =
    reply.medianMinutes === null
      ? "No first replies yet this month."
      : `Median first reply this month: ${shortDuration(reply.medianMinutes)}.`;
  const Icon = reply.waiting === 0 ? CheckCircle2 : reply.late > 0 ? AlertTriangle : Clock;
  const nextId = reply.nextId;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3.5 rounded-[22px] bg-[#0d0d0d] py-3 pr-3 pl-3.5 text-[#f4f3ee] sm:flex-nowrap dark:bg-[#050505] dark:shadow-[inset_0_0_0_1px_#2a2a2a]"
    >
      <span
        aria-hidden
        className="grid size-10 shrink-0 place-items-center rounded-full bg-[#2a2a26]"
      >
        <Icon className="size-[18px]" />
      </span>
      <p className="min-w-0 flex-1 text-[13.5px] text-[#b9b6ac]">
        <b className="block text-[15.5px] font-semibold text-[#f4f3ee]">
          {reply.waiting === 0
            ? `Every new ${one} has had a first reply`
            : `${reply.waiting} new ${reply.waiting === 1 ? one : many} waiting for a first reply`}
        </b>
        {reply.late > 0 &&
          `${reply.late} ${reply.late === 1 ? "is" : "are"} past the reply-by time. `}
        {median}
      </p>
      {reply.waiting > 0 && nextId && (
        <button
          type="button"
          onClick={() => onOpen(nextId)}
          className="flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-[#f4f3ee] px-4 text-sm font-semibold text-[#0d0d0d] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4f3ee] sm:w-auto"
        >
          {reply.late > 0 ? "Open the most overdue" : "Open the next one"}
          <ArrowRight aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}
