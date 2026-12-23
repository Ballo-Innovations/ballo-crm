"use client";

import type { LabelGroups } from "@/modules/industry/types";
import { useIndustry, useVocabulary, useWord } from "@/components/industry/industry-provider";
import { withArticle } from "@/modules/industry/service";
import type { SeverityCount } from "@/modules/cases/types";
import { useOptimistic, useTransition, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Activity, LayoutGrid, List, Plus, TriangleAlert, Wallet } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit } from "@/components/shared/docked-drawer";
import { ExportCsvButton } from "@/components/shared/export-csv-button";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import { EmptyState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { useCustomFields } from "@/components/customfields/custom-fields-provider";
import {
  CustomColumnsPicker,
  customColumns,
  customFilterGroups,
  customSelected,
  nextCustomFilter,
} from "@/components/customfields/custom-list";
import { Pagination } from "@/components/shared/pagination";
import { useSectors } from "@/components/sectors/sectors-provider";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { listParamsToQuery, toggleSort } from "@/modules/accounts/service";
import { sectorFilterOptions } from "@/modules/sectors/service";
import type { SectorOption } from "@/modules/sectors/types";
import {
  LIFECYCLES,
  TIERS,
  type AccountEditFields,
  type AccountListParams,
  type AccountListResult,
  type AccountRow,
  type AccountSection as Section,
  type AccountSortKey,
  type AccountsView,
  ACCOUNTS_VIEW_COOKIE,
} from "@/modules/accounts/types";

import { AccountCards } from "./account-cards";
import { BulkBar } from "./bulk-bar";

import { AccountDrawer, type OverviewState } from "./account-drawer";
import { AccountForm } from "./account-form";
import { PersonForm } from "./person-form";
import { StatusMenu } from "@/components/shared/status-menu";
import { cn } from "@/lib/utils";
import type { AccountDeal, RecommendationCard } from "@/modules/intelligence/types";

import type { ContactsState } from "./contacts-tab";
import type { ServicesState } from "./services-tab";
import type { TimelineState } from "./timeline-tab";

/** The filters; the sector list is the organisation's own (E12-15). */
const groups = (
  sectors: readonly SectorOption[],
  { tier: TIER_LABEL }: LabelGroups,
): FilterGroup[] => [
  { key: "sector", label: "Sector", options: sectorFilterOptions(sectors) },
  { key: "tier", label: "Tier", options: TIERS.map((v) => ({ value: v, label: TIER_LABEL[v] })) },
];

/** Phones have no column headers, so sorting is a menu there. */
const PHONE_SORTS: { value: string; label: string }[] = [
  { value: "-arr", label: "ARR, highest first" },
  { value: "arr", label: "ARR, lowest first" },
  { value: "name", label: "Name, A to Z" },
  { value: "-name", label: "Name, Z to A" },
  { value: "-pipeline", label: "Open pipeline, highest first" },
  { value: "-engagement", label: "Engagement, highest first" },
  { value: "tier", label: "Tier" },
  { value: "lifecycle", label: "Lifecycle" },
];

function Money({ ngwee }: { ngwee: number }) {
  const fmt = useFormat();
  return <span title={fmt.money(ngwee)}>{fmt.moneyCompact(ngwee)}</span>;
}

/**
 * Engagement as a short bar and its number, in ink whatever the score: the length and the
 * number carry it, and lime is never a status (page review).
 */
function EngagementBar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span aria-hidden className="bg-card block h-1.5 w-12 overflow-hidden rounded-full">
        <span className="bg-ink block h-full rounded-full" style={{ width: `${v}%` }} />
      </span>
      <span className="min-w-6 tabular-nums">{v}</span>
    </span>
  );
}

/** Lifecycle as a pill, like contract status: black when active, red at risk (A2 design). */
function LifecyclePill({
  lifecycle,
  label,
}: {
  lifecycle: AccountRow["lifecycle"];
  label: string;
}) {
  return (
    <Pill
      strong={lifecycle === "ACTIVE"}
      className={cn(
        lifecycle === "AT_RISK" && "bg-danger border-danger font-medium text-white",
        lifecycle !== "ACTIVE" && lifecycle !== "AT_RISK" && "bg-card",
      )}
    >
      {label}
    </Pill>
  );
}

const COLUMNS = ({
  tier: TIER_LABEL,
  lifecycle: LIFECYCLE_LABEL,
}: LabelGroups): Column<AccountRow>[] => [
  {
    key: "name",
    header: "Account",
    sortKey: "name",
    cell: (r) => (
      <span className="block min-w-0 leading-tight">
        <span data-account-name className="block truncate font-medium">
          {r.name}
        </span>
        <span className="text-mute mt-0.5 block text-[13px] font-normal">
          {[r.sectorName, r.city, TIER_LABEL[r.tier]].filter(Boolean).join(" · ")}
        </span>
      </span>
    ),
  },
  {
    key: "lifecycle",
    header: "Lifecycle",
    sortKey: "lifecycle",
    cell: (r) => <LifecyclePill lifecycle={r.lifecycle} label={LIFECYCLE_LABEL[r.lifecycle]} />,
  },
  {
    key: "owner",
    header: "Owner",
    sortKey: "owner",
    lowPriority: true,
    hideOnPhone: true,
    cell: (r) => r.owner,
  },
  {
    key: "arr",
    header: "ARR",
    term: "arr",
    sortKey: "arr",
    numeric: true,
    cell: (r) => <Money ngwee={r.arr} />,
  },
  {
    key: "pipeline",
    header: "Open pipeline",
    term: "openPipeline",
    sortKey: "pipeline",
    numeric: true,
    lowPriority: true,
    cell: (r) => <Money ngwee={r.pipeline} />,
  },
  {
    key: "engagement",
    header: "Engagement",
    term: "engagement",
    sortKey: "engagement",
    numeric: true,
    lowPriority: true,
    hideOnPhone: true,
    cell: (r) => <EngagementBar value={r.engagementScore} />,
  },
];

/**
 * The accounts list (E2-01) with the account drawer (E2-02). All state lives in the URL;
 * the server filters, sorts, pages and loads the open account.
 */
export function AccountsList({
  params,
  result,
  openId,
  overview,
  section,
  contacts,
  services,
  timeline,
  canEdit,
  consent = null,
  deals = [],
  recommendations = null,
  rulesOn = true,
  canCreateDeal = false,
  canRegenerate = false,
  canContact = false,
  canSyncEspf = false,
  editFields = null,
  owners = [],
  openCases = [],
  view: viewMode = "list",
  canAssign = false,
  assignOwners = [],
}: {
  params: AccountListParams;
  result: AccountListResult;
  openId: string | null;
  overview: OverviewState;
  section: Section;
  contacts: ContactsState | null;
  services: ServicesState | null;
  timeline: TimelineState | null;
  canEdit: boolean;
  consent?: { value: boolean; canEdit: boolean } | null;
  /** The open account's open deals, for their grade badges (E4-04). */
  deals?: AccountDeal[];
  /** The open account's recommendations (E5-03); null hides the section. */
  recommendations?: RecommendationCard[] | null;
  /** The organisation has recommendation rules switched on (E12-20); false explains an empty list. */
  rulesOn?: boolean;
  canCreateDeal?: boolean;
  editFields?: AccountEditFields | null;
  owners?: { id: string; name: string }[];
  /** The open account's open support cases by severity (E19-05). */
  openCases?: SeverityCount[];
  canRegenerate?: boolean;
  /** Call and SMS a contact (E9-06). */
  canContact?: boolean;
  /** Sync the account to eSPF (E9-07). */
  canSyncEspf?: boolean;
  /** List or cards; from the URL, else the user's last choice (cookie). */
  view?: AccountsView;
  /** The user may change account owners in bulk (managers and admins). */
  canAssign?: boolean;
  /** Who accounts may be handed to, for the bulk owner change. */
  assignOwners?: { id: string; name: string }[];
}) {
  const vocabulary = useVocabulary();
  const w = useWord();
  // E21-01: who the organisation serves decides which New buttons and views it gets.
  const { serves } = useIndustry();
  const personWord = w("contact", { lower: true });
  const newButtons = (variant: "hero" | "tertiary") => (
    <>
      {serves !== "PEOPLE" && (
        <AppButton variant={variant} icon={Plus} onClick={() => setOpen("new")}>
          {`New ${w("account", { lower: true })}`}
        </AppButton>
      )}
      {serves !== "ORGANISATIONS" && (
        <AppButton
          variant={serves === "PEOPLE" ? variant : "secondary"}
          icon={Plus}
          onClick={() => setOpen("new-person")}
        >
          {`New ${personWord}`}
        </AppButton>
      )}
    </>
  );
  const router = useRouter();
  const pathname = usePathname();
  const { options: sectors } = useSectors();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  // What the user just asked for, before the server answers: quick clicks build on each other
  // instead of on the URL from before the first one landed.
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);
  const [sectionView, setSectionView] = useOptimistic(section);
  const [sectionPending, startSection] = useTransition();

  // The latest list, drawer and tab the user asked for, updated at once, so separate
  // navigations (close the drawer, change a filter) build on each other's newest value
  // instead of on a render that is about to be replaced.
  const latest = useRef({ view: params, open: openId, tab: section });
  const seen = useRef({ params, openId, section });
  if (
    seen.current.params !== params ||
    seen.current.openId !== openId ||
    seen.current.section !== section
  ) {
    seen.current = { params, openId, section };
    latest.current = { view: params, open: openId, tab: section };
  }

  function href(list: AccountListParams, open: string | null, tab: Section) {
    const query = listParamsToQuery(list);
    if (open) query.open = open;
    if (open && tab !== "overview") query.section = tab;
    const qs = new URLSearchParams(query).toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  function go(next: Partial<AccountListParams>, keepPage = false) {
    const base = latest.current.view;
    const merged = { ...base, ...next, page: keepPage ? (next.page ?? base.page) : 1 };
    latest.current = { ...latest.current, view: merged };
    const url = href(merged, latest.current.open, latest.current.tab);
    startTransition(() => {
      setView(merged);
      router.replace(url, { scroll: false });
    });
  }

  function setOpen(id: string | null) {
    // A second click on the record that is already opening must not start the navigation
    // again: on a slow server each restart cancels the one in flight and the drawer never opens.
    if (id !== null && id === latest.current.open) return;
    latest.current = { ...latest.current, open: id };
    const url = href(latest.current.view, id, latest.current.tab);
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }

  function setSection(tab: Section) {
    latest.current = { ...latest.current, tab };
    const url = href(latest.current.view, latest.current.open, tab);
    startSection(() => {
      setSectionView(tab);
      router.replace(url, { scroll: false });
    });
  }

  // Ticked accounts (R5 multi-select); only those on the current page count.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const onPage = new Set(result.rows.map((r) => r.id));
  const selected = new Set([...picked].filter((id) => onPage.has(id)));
  const selectedArr = result.rows.filter((r) => selected.has(r.id)).reduce((a, r) => a + r.arr, 0);
  function togglePick(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }
  const shownView: AccountsView = view.view === "cards" ? "cards" : viewMode;
  function setViewMode(next: AccountsView) {
    // Remembered for next time; the URL carries it now so the server loads what cards need.
    document.cookie = `${ACCOUNTS_VIEW_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    go({ view: next === "cards" ? "cards" : undefined }, true);
  }

  const clearAll = () => go({ q: "", sector: [], tier: [], lifecycle: [], cf: undefined });
  // E18-03: the organisation's custom fields as filters and optional columns.
  const cfDefs = useCustomFields("ACCOUNT");

  return (
    <DockedSplit>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {result.grandTotal > 0 && (
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Account totals">
            {[
              {
                icon: Wallet,
                value: result.summary.arr,
                label: "Total ARR",
                note: `${result.summary.accounts} ${w("account", { plural: result.summary.accounts !== 1, lower: true })}`,
                highlight: true,
              },
              {
                icon: Activity,
                value: result.summary.pipeline,
                label: "Open pipeline",
                note: `${result.summary.withPipeline} with open deals`,
              },
              {
                icon: TriangleAlert,
                value: result.summary.atRiskArr,
                label: "ARR at risk",
                note: `${result.summary.atRisk} at risk`,
                lifecycle: "AT_RISK" as const,
              },
            ].map((k) => (
              <div
                key={k.label}
                className="bg-card rounded-card flex min-w-0 flex-col gap-1 p-3 md:flex-row md:items-center md:gap-3 md:p-4"
              >
                {/*
                Page review: the highlighted figure's icon is ink, since the hero New button
                in the same card is its one lime element.
              */}
                <span
                  aria-hidden
                  className={cn(
                    "hidden size-9 shrink-0 place-items-center rounded-full md:grid",
                    k.highlight ? "bg-ink text-shell" : "bg-soft",
                  )}
                >
                  <k.icon className="size-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-lg font-bold tabular-nums md:text-[22px]">
                    {k.lifecycle ? (
                      <button
                        type="button"
                        onClick={() => go({ lifecycle: [k.lifecycle] })}
                        className="hover:underline"
                      >
                        <Money ngwee={k.value} />
                      </button>
                    ) : (
                      <Money ngwee={k.value} />
                    )}
                  </p>
                  <p className="text-xs leading-tight opacity-75">
                    {k.label}
                    <span className="block">{k.note}</span>
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
        {result.grandTotal === 0 ? (
          <section className="bg-card rounded-card p-4 md:p-[26px]">
            <EmptyState
              title={`No ${w("account", { plural: true, lower: true })} yet`}
              text={
                canCreateDeal
                  ? `Add one, or convert a qualified ${w("lead", { lower: true })} into one.`
                  : `${w("account", { plural: true })} you or your team own will show here.`
              }
              actions={
                canCreateDeal ? (
                  <>
                    {newButtons("hero")}
                    <AppButton
                      variant="secondary"
                      icon={Plus}
                      onClick={() => router.push("/leads?view=capture")}
                    >
                      {`Add ${withArticle(w("lead", { lower: true }))}`}
                    </AppButton>
                  </>
                ) : null
              }
            />
          </section>
        ) : (
          <>
            <div className="bg-card rounded-card flex flex-col gap-3 p-4 md:px-[26px] md:py-4">
              {serves === "BOTH" && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {serves === "BOTH" ? (
                    <div
                      role="tablist"
                      aria-label="Show"
                      className="bg-soft flex gap-1 rounded-full p-1"
                      data-testid="kind-tabs"
                    >
                      {(
                        [
                          [undefined, "All"],
                          ["ORGANISATION", w("account", { plural: true })],
                          ["PERSON", w("contact", { plural: true })],
                        ] as const
                      ).map(([kind, label]) => (
                        <button
                          key={label}
                          type="button"
                          role="tab"
                          aria-selected={view.kind === kind}
                          onClick={() => go({ kind })}
                          className={cn(
                            "h-8 rounded-full px-3.5 text-sm font-semibold transition-colors",
                            view.kind === kind ? "bg-ink text-shell" : "hover:bg-line",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
              <FilterBar
                searchLabel={`Search ${w("account", { plural: true, lower: true })}`}
                searchPlaceholder={`Search ${w("account", { plural: true, lower: true })}`}
                search={view.q}
                onSearchChange={(q) => go({ q })}
                groups={[
                  ...groups(sectors, vocabulary.labels).map((g) =>
                    g.key === "sector" ? { ...g, label: w("sector") } : g,
                  ),
                  ...customFilterGroups(cfDefs),
                ]}
                selected={{
                  sector: view.sector,
                  tier: view.tier,
                  ...customSelected(view.cf),
                }}
                onSelectedChange={(key, values) => {
                  const cf = nextCustomFilter(view.cf, key, values);
                  go(cf ? { cf } : { [key]: values });
                }}
                shown={result.total}
                total={result.grandTotal}
                onClearAll={clearAll}
                compact
                leading={
                  <StatusMenu
                    value={
                      view.lifecycle.length === 0
                        ? "ALL"
                        : view.lifecycle.length === 1
                          ? view.lifecycle[0]
                          : "MIXED"
                    }
                    options={[
                      { key: "ALL", label: "All", count: result.summary.accounts },
                      ...LIFECYCLES.map((l) => ({
                        key: l,
                        label: vocabulary.labels.lifecycle[l],
                        count: result.summary.counts[l],
                      })),
                      ...(view.lifecycle.length > 1
                        ? [{ key: "MIXED" as const, label: "Several" }]
                        : []),
                    ]}
                    onChange={(key) =>
                      key !== "MIXED" && go({ lifecycle: key === "ALL" ? [] : [key] })
                    }
                  />
                }
              >
                <label className="bg-soft flex h-10 items-center gap-1.5 rounded-full pr-2 pl-3.5 text-sm md:hidden">
                  <span className="text-mute">Sort</span>
                  <select
                    aria-label="Sort by"
                    value={`${view.dir === "desc" ? "-" : ""}${view.sort}`}
                    onChange={(e) => {
                      const v = e.target.value;
                      const desc = v.startsWith("-");
                      go({
                        sort: (desc ? v.slice(1) : v) as AccountSortKey,
                        dir: desc ? "desc" : "asc",
                      });
                    }}
                    className="max-w-[44vw] truncate bg-transparent font-semibold outline-none"
                  >
                    {PHONE_SORTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <CustomColumnsPicker
                  defs={cfDefs}
                  selected={view.cols ?? []}
                  onChange={(cols) => go({ cols }, true)}
                />
                <ExportCsvButton entity="accounts" query={listParamsToQuery(view)} iconOnly />
                <div
                  role="group"
                  aria-label="Show as"
                  className="bg-soft flex h-10 shrink-0 items-center rounded-full p-1"
                >
                  {(
                    [
                      ["list", "List", List],
                      ["cards", "Cards", LayoutGrid],
                    ] as const
                  ).map(([key, label, Icon]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={shownView === key}
                      aria-label={label}
                      title={label}
                      onClick={() => setViewMode(key)}
                      className={cn(
                        "inline-flex h-8 w-9 items-center justify-center rounded-full transition-colors",
                        shownView === key
                          ? "bg-card text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
                          : "text-mute hover:text-ink",
                      )}
                    >
                      <Icon aria-hidden className="size-4" />
                    </button>
                  ))}
                </div>
                {canCreateDeal && newButtons("hero")}
              </FilterBar>
            </div>

            <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
              {selected.size > 0 && (
                <BulkBar
                  ids={[...selected]}
                  arr={selectedArr}
                  owners={assignOwners}
                  canAssign={canAssign}
                  onClear={() => setPicked(new Set())}
                  onDone={() => {
                    setPicked(new Set());
                    router.refresh();
                  }}
                />
              )}

              <LoadingVeil loading={pending} label="Loading accounts">
                {result.total === 0 ? (
                  <NoResults
                    title={`No ${w("account", { plural: true, lower: true })} match`}
                    text={
                      params.q
                        ? `Nothing matches "${params.q}" with these filters. Check the spelling or try a company or contact name.`
                        : "No account matches these filters."
                    }
                    onClear={clearAll}
                  />
                ) : shownView === "cards" ? (
                  <AccountCards
                    rows={result.rows}
                    labels={vocabulary.labels}
                    openId={openView}
                    onOpen={(id) => router.push(`/accounts/${id}`)}
                    selected={selected}
                    onToggle={togglePick}
                  />
                ) : (
                  <DataTable
                    selected={selected}
                    onSelectedChange={setPicked}
                    label="Accounts"
                    rows={result.rows}
                    columns={[
                      { ...COLUMNS(vocabulary.labels)[0], header: w("account") },
                      ...COLUMNS(vocabulary.labels).slice(1),
                      ...customColumns<AccountRow>(cfDefs, view.cols),
                    ]}
                    getRowId={(r) => r.id}
                    openId={openView}
                    onRowClick={(r) => router.push(`/accounts/${r.id}`)}
                    compact={!!openView}
                    sort={{ key: view.sort, dir: view.dir }}
                    onSortChange={(key) => go(toggleSort(view, key as AccountSortKey))}
                  />
                )}
              </LoadingVeil>

              <Pagination
                page={result.page}
                pageCount={result.pageCount}
                onPageChange={(page) => go({ page }, true)}
              />
            </section>
          </>
        )}
      </div>

      {openView === "new-person" ? (
        <DockedDrawer open onClose={() => setOpen(null)} title={`New ${personWord}`}>
          {canCreateDeal ? (
            <PersonForm owners={owners ?? []} onDone={() => setOpen(null)} />
          ) : (
            <EmptyState
              title={`You can't add ${w("contact", { plural: true, lower: true })}`}
              text="Ask a manager or admin to add them for you."
              actions={null}
            />
          )}
        </DockedDrawer>
      ) : openView === "new" ? (
        <DockedDrawer
          open
          onClose={() => setOpen(null)}
          title={`New ${w("account", { lower: true })}`}
        >
          {canCreateDeal ? (
            <AccountForm
              account={null}
              ownerName=""
              owners={owners ?? []}
              onDone={() => setOpen(null)}
            />
          ) : (
            <EmptyState
              title="You can't add accounts"
              text="Ask a manager or admin to add it for you."
              actions={null}
            />
          )}
        </DockedDrawer>
      ) : (
        <AccountDrawer
          open={!!openView}
          loading={drawerPending && openView !== openId}
          overview={overview}
          onClose={() => setOpen(null)}
          onRetry={() => router.refresh()}
          section={sectionView}
          onSectionChange={setSection}
          sectionLoading={sectionPending && sectionView !== section}
          contacts={contacts}
          services={services}
          timeline={timeline}
          canEdit={canEdit}
          consent={consent}
          deals={deals}
          recommendations={recommendations}
          rulesOn={rulesOn}
          canCreateDeal={canCreateDeal}
          canRegenerate={canRegenerate}
          canContact={canContact}
          canSyncEspf={canSyncEspf}
          editFields={editFields}
          owners={owners}
          openCases={openCases}
        />
      )}
    </DockedSplit>
  );
}
