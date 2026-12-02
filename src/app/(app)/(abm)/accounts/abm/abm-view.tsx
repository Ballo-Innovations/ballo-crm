"use client";

import { useOptimistic, useRef, useTransition } from "react";
import { Tier } from "@prisma/client";
import { useRouter } from "next/navigation";

import { CommitteeEditor } from "@/components/abm/committee-map";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import {
  EmptyState,
  ErrorState,
  GhostRows,
  LoadingVeil,
  NoResults,
} from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { formatDate } from "@/lib/dates";
import { formatZMW, formatZMWCompact } from "@/lib/money";
import { abmParamsToQuery, toggleAbmSort } from "@/modules/abm/service";
import {
  STRATEGIC_TIERS,
  type AbmAccountDetail,
  type AbmParams,
  type AbmSortKey,
  type StrategicListResult,
  type StrategicRow,
} from "@/modules/abm/types";
import { SECTOR_LABEL, TIER_LABEL } from "@/modules/accounts/types";
import { STAGE_LABEL } from "@/modules/pipeline/types";
import { GeneratePlaybookButton } from "./generate-playbook";

/** What the page loaded for `?open=`: the account, null (missing, hidden or Tier 3), or an error. */
export type AbmDetailState = AbmAccountDetail | null | "error";

const GROUPS: FilterGroup[] = [
  {
    key: "tier",
    label: "Tier",
    options: STRATEGIC_TIERS.map((t) => ({ value: t, label: TIER_LABEL[t] })),
  },
];

function Money({ ngwee }: { ngwee: number }) {
  return <span title={formatZMW(ngwee)}>{formatZMWCompact(ngwee)}</span>;
}

const COLUMNS: Column<StrategicRow>[] = [
  {
    key: "name",
    header: "Account",
    sortKey: "name",
    cell: (r) => (
      <span className="flex min-w-0 items-center gap-3">
        <EntityAvatar name={r.name} size={32} className="hidden md:inline-grid" />
        <span data-account-name className="block min-w-0 truncate">
          {r.name}
        </span>
      </span>
    ),
  },
  { key: "sector", header: "Sector", sortKey: "sector", cell: (r) => SECTOR_LABEL[r.sector] },
  {
    key: "tier",
    header: "Tier",
    sortKey: "tier",
    cell: (r) => <Pill strong={r.tier === Tier.TIER1}>{TIER_LABEL[r.tier]}</Pill>,
  },
  { key: "owner", header: "Owner", sortKey: "owner", lowPriority: true, cell: (r) => r.owner },
  {
    key: "arr",
    header: "ARR",
    sortKey: "arr",
    numeric: true,
    cell: (r) => <Money ngwee={r.arr} />,
  },
  {
    key: "engagement",
    header: "Engagement",
    sortKey: "engagement",
    numeric: true,
    cell: (r) => r.engagementScore,
  },
  {
    key: "pipeline",
    header: "Open pipeline",
    sortKey: "pipeline",
    numeric: true,
    cell: (r) => <Money ngwee={r.pipeline} />,
  },
];

/**
 * The ABM tab (E3-03): strategic (Tier 1 and 2) accounts, searchable and sortable, with the URL
 * as the state. A row opens the account's buying committees and account plan in the drawer.
 */
export function AbmView({
  params,
  result,
  openId,
  detail,
}: {
  params: AbmParams;
  result: StrategicListResult | "error";
  openId: string | null;
  detail: AbmDetailState;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);
  const latest = useRef({ view: params, open: openId });
  const seen = useRef({ params, openId });
  if (seen.current.params !== params || seen.current.openId !== openId) {
    seen.current = { params, openId };
    latest.current = { view: params, open: openId };
  }

  function href(p: AbmParams, open: string | null) {
    const query = abmParamsToQuery(p);
    if (open) query.open = open;
    // The visible URL is /accounts?tab=abm (next.config.ts rewrites it to this route).
    return `/accounts?${new URLSearchParams(query).toString()}`;
  }

  function go(next: Partial<AbmParams>) {
    const merged = { ...latest.current.view, ...next };
    latest.current = { ...latest.current, view: merged };
    const url = href(merged, latest.current.open);
    startTransition(() => {
      setView(merged);
      router.replace(url, { scroll: false });
    });
  }

  function setOpen(id: string | null) {
    latest.current = { ...latest.current, open: id };
    const url = href(latest.current.view, id);
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }

  const clearAll = () => go({ q: "", tier: [] });

  return (
    <DockedSplit>
      <section
        aria-label="Strategic accounts"
        className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]"
      >
        {result === "error" ? (
          <ErrorState
            title="Strategic accounts didn't load"
            text="Something went wrong on our side. Try again in a moment."
            onRetry={() => router.refresh()}
          />
        ) : result.grandTotal === 0 ? (
          <EmptyState
            title="No strategic accounts yet"
            text="Tier 1 and Tier 2 accounts show here. Set an account's tier to add it."
            actions={null}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <FilterBar
              searchLabel="Search strategic accounts"
              searchPlaceholder="Search name, sector or owner"
              search={view.q}
              onSearchChange={(q) => go({ q })}
              groups={GROUPS}
              selected={{ tier: view.tier }}
              onSelectedChange={(_key, values) =>
                go({ tier: STRATEGIC_TIERS.filter((t) => values.includes(t)) })
              }
              shown={result.total}
              total={result.grandTotal}
              onClearAll={clearAll}
            />
            <LoadingVeil loading={pending} label="Loading strategic accounts">
              {result.total === 0 ? (
                <NoResults
                  title="No strategic accounts match"
                  text={
                    params.q
                      ? `Nothing matches "${params.q}". Try an account, sector or owner name.`
                      : "No strategic account matches these filters."
                  }
                  onClear={clearAll}
                />
              ) : (
                <DataTable
                  label="Strategic accounts"
                  rows={result.rows}
                  columns={COLUMNS}
                  getRowId={(r) => r.id}
                  openId={openView}
                  onRowClick={(r) => setOpen(r.id)}
                  compact={!!openView}
                  sort={{ key: view.sort, dir: view.dir }}
                  onSortChange={(key) => go(toggleAbmSort(view, key as AbmSortKey))}
                />
              )}
            </LoadingVeil>
          </div>
        )}
      </section>

      <AbmDrawer
        open={!!openView}
        loading={drawerPending && openView !== openId}
        detail={detail}
        onClose={() => setOpen(null)}
        onRetry={() => router.refresh()}
      />
    </DockedSplit>
  );
}

function AbmDrawer({
  open,
  loading,
  detail,
  onClose,
  onRetry,
}: {
  open: boolean;
  loading: boolean;
  detail: AbmDetailState;
  onClose: () => void;
  onRetry: () => void;
}) {
  const account = detail && detail !== "error" && !loading ? detail : null;
  return (
    <DockedDrawer
      open={open}
      onClose={onClose}
      title={account?.name ?? "Account"}
      subtitle={
        account
          ? `${SECTOR_LABEL[account.sector]} - ${TIER_LABEL[account.tier]} - ${account.owner}`
          : undefined
      }
      avatar={account && <EntityAvatar name={account.name} />}
    >
      {loading ? (
        <GhostRows count={4} />
      ) : detail === "error" ? (
        <ErrorState
          title="This account didn't load"
          text="Something went wrong on our side. Try again in a moment."
          onRetry={onRetry}
        />
      ) : !account ? (
        <EmptyState
          title="Account not available"
          text="It may have been removed, it is not Tier 1 or 2, or it belongs to another team."
          actions={null}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <section aria-labelledby="abm-committee-h" className="flex flex-col gap-3">
            <h3 id="abm-committee-h" className="text-[15px] font-semibold">
              Buying committee
            </h3>
            {account.deals.length === 0 ? (
              <p className="text-mute text-sm">No open deals, so no buying committee to map yet.</p>
            ) : (
              account.deals.map((d) => (
                <article key={d.id} aria-label={`Deal ${d.name}`} className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <h4 className="truncate text-sm font-semibold">{d.name}</h4>
                    <span className="text-mute shrink-0 text-xs">
                      {STAGE_LABEL[d.stage]} - {formatZMWCompact(d.amount)}
                    </span>
                  </div>
                  <CommitteeEditor committee={d.committee} />
                </article>
              ))
            )}
          </section>

          <section aria-labelledby="abm-plan-h" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="abm-plan-h" className="text-[15px] font-semibold">
                Account plan
              </h3>
              <GeneratePlaybookButton accountId={account.id} />
            </div>
            {account.plan ? (
              <div className="flex flex-col gap-3 text-sm">
                <div>
                  <p className="text-mute text-xs">Objectives</p>
                  <p className="whitespace-pre-line">{account.plan.objectives}</p>
                </div>
                <div>
                  <p className="text-mute text-xs">Strategy</p>
                  <p className="whitespace-pre-line">{account.plan.strategy}</p>
                </div>
                <div>
                  <p className="text-mute text-xs">Playbook</p>
                  {account.plan.playbook.length ? (
                    <ul className="flex flex-col gap-1">
                      {account.plan.playbook.map((t, i) => (
                        <li key={`${i}-${t.task}`} className="flex items-start gap-2">
                          <span aria-hidden className="pt-0.5">
                            {t.done ? "[x]" : "[ ]"}
                          </span>
                          <span className={t.done ? "text-mute line-through" : undefined}>
                            {t.task}
                            <span className="sr-only">{t.done ? " (done)" : " (to do)"}</span>
                            {t.dueDate && (
                              <span className="text-mute text-xs">
                                {" "}
                                by {formatDate(new Date(t.dueDate), { year: true })}
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-mute">No playbook tasks yet.</p>
                  )}
                </div>
                <p className="text-mute text-xs">
                  Updated {formatDate(account.plan.updatedAt, { year: true })}
                </p>
              </div>
            ) : (
              <p className="text-mute text-sm">No account plan yet.</p>
            )}
          </section>
        </div>
      )}
    </DockedDrawer>
  );
}
