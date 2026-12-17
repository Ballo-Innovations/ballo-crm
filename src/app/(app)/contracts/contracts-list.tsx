"use client";

import { useRef, useState, useTransition } from "react";
import { FileSignature, Plus, Repeat, Search, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { DataTable, type Column, type TableSort } from "@/components/shared/data-table";
import { EmptyState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { ContractTotals } from "@/modules/contracts/queries";
import { CONTRACT_FILTERS, type ContractFilter } from "@/modules/contracts/service";
import { CONTRACT_STATUS_LABEL, type ContractRow } from "@/modules/contracts/types";

const STRONG = new Set(["SIGNED", "ACTIVE"]);
const FILTER_KEYS = Object.keys(CONTRACT_FILTERS) as ContractFilter[];

/** Compact money in the organisation's currency, for a table cell. */
export function CompactMoney({ minor }: { minor: number }) {
  return <>{useFormat().moneyCompact(minor)}</>;
}

/** A calendar date (stored as midnight UTC), for a table cell. */
export function Day({ at }: { at: Date | string }) {
  return <>{useFormat().day(at)}</>;
}

const COLUMNS: Column<ContractRow>[] = [
  {
    key: "title",
    header: "Contract",
    sortKey: "title",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-contract-title className="block truncate">
          {r.title}
        </span>
        <span className="text-mute block text-xs font-normal">{r.accountName}</span>
      </span>
    ),
  },
  {
    key: "status",
    header: "Status",
    cell: (r) => <Pill strong={STRONG.has(r.status)}>{CONTRACT_STATUS_LABEL[r.status]}</Pill>,
  },
  { key: "template", header: "Template", lowPriority: true, cell: (r) => r.templateName },
  {
    key: "value",
    header: "Annual value",
    numeric: true,
    sortKey: "value",
    cell: (r) => <CompactMoney minor={r.annualValue} />,
  },
  {
    key: "ends",
    header: "Ends",
    numeric: true,
    sortKey: "ends",
    cell: (r) => <Day at={r.endDate} />,
  },
];

const NEW_LINK =
  "bg-signal text-signal-fg group inline-flex h-11 shrink-0 items-center gap-2 rounded-full pr-5 pl-1.5 text-sm font-semibold whitespace-nowrap hover:opacity-90";

function NewContractLink() {
  return (
    <Link href="/contracts/new" className={NEW_LINK}>
      <span className="bg-signal-fg text-signal grid size-[34px] place-items-center rounded-full transition-transform duration-200 group-hover:rotate-[-8deg]">
        <Plus className="size-4" aria-hidden />
      </span>
      New contract
    </Link>
  );
}

/** The contract repository; a row opens the contract's own page (E7-02). */
export function ContractsList({
  q,
  filter,
  sort,
  result,
  canSend,
}: {
  q: string;
  filter: ContractFilter;
  sort: TableSort;
  result: {
    rows: ContractRow[];
    total: number;
    totals: ContractTotals;
    counts: Record<ContractFilter, number>;
  };
  canSend: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const fmt = useFormat();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(q);
  const [opening, setOpening] = useState<string | null>(null);

  function url(next: { q?: string; filter?: ContractFilter; sort?: TableSort }) {
    const p = new URLSearchParams();
    const query = next.q ?? search;
    if (query) p.set("q", query);
    const f = next.filter ?? filter;
    if (f !== "all") p.set("status", f);
    const so = next.sort ?? sort;
    if (so.key !== "updated") p.set("sort", `${so.key}.${so.dir}`);
    const qs = p.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  function open(id: string) {
    setOpening(id);
    startTransition(() => router.push(`/contracts/${id}`));
  }
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function onSearch(v: string) {
    setSearch(v);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(
      () => startTransition(() => router.replace(url({ q: v }), { scroll: false })),
      250,
    );
  }

  function go(next: { filter?: ContractFilter; sort?: TableSort }) {
    startTransition(() => router.replace(url(next), { scroll: false }));
  }
  function onSort(key: string) {
    const dir =
      sort.key === key ? (sort.dir === "asc" ? "desc" : "asc") : key === "value" ? "desc" : "asc";
    go({ sort: { key, dir } });
  }

  return (
    <>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {result.total === 0 ? (
          <EmptyState
            title="No contracts yet"
            text="Create the first one from a template: pick the account, then fill the contract itself."
            actions={canSend && <NewContractLink />}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Contract totals">
              {[
                {
                  icon: Wallet,
                  value: result.totals.live,
                  label: "Live annual value",
                  note: `${result.totals.liveCount} live`,
                  highlight: true,
                },
                {
                  icon: Repeat,
                  value: result.totals.renewing,
                  label: "Ending in 90 days",
                  note: `${result.totals.renewingCount} to renew`,
                  filter: "renewing" as const,
                },
                {
                  icon: FileSignature,
                  value: result.totals.out,
                  label: "Out for signature",
                  note: `${result.totals.outCount} waiting`,
                  filter: "out" as const,
                },
              ].map((k) => (
                <div
                  key={k.label}
                  className="bg-soft flex min-w-0 flex-col gap-1 rounded-[18px] p-3 md:flex-row md:items-center md:gap-3 md:p-4"
                >
                  {/*
                    Page review: the highlighted figure's icon is ink, since the hero New button
                    in the same card is its one lime element.
                  */}
                  <span
                    aria-hidden
                    className={cn(
                      "hidden size-9 shrink-0 place-items-center rounded-full md:grid",
                      k.highlight ? "bg-ink text-shell" : "bg-card",
                    )}
                  >
                    <k.icon className="size-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-lg font-bold tabular-nums md:text-[22px]">
                      {k.filter ? (
                        <button
                          type="button"
                          onClick={() => go({ filter: k.filter })}
                          className="hover:underline"
                        >
                          {fmt.moneyCompact(k.value)}
                        </button>
                      ) : (
                        fmt.moneyCompact(k.value)
                      )}
                    </p>
                    <p className="text-xs leading-tight opacity-75 md:text-xs">
                      {k.label}
                      <span className="block">{k.note}</span>
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <div
              role="tablist"
              aria-label="Contract status"
              className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
            >
              {FILTER_KEYS.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => go({ filter: f })}
                  className={cn(
                    "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap transition-colors",
                    filter === f ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {CONTRACT_FILTERS[f].label}
                  <span
                    className={cn(
                      "text-xs tabular-nums",
                      filter === f ? "opacity-70" : "text-mute",
                    )}
                  >
                    {result.counts[f]}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="bg-soft focus-within:border-ink focus-within:bg-card flex h-11 min-w-[200px] flex-1 items-center gap-2 rounded-full border-[1.5px] border-transparent px-4">
                <Search className="text-mute size-4 shrink-0" aria-hidden />
                <span className="sr-only">Search contracts</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => onSearch(e.target.value)}
                  placeholder="Search contract or account"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </label>
              <span className="text-mute text-[13px]">
                {result.rows.length} of {result.counts[filter]}
              </span>
              {canSend && <NewContractLink />}
            </div>
            <LoadingVeil loading={pending} label="Loading contracts">
              {result.rows.length === 0 ? (
                <NoResults
                  title="No contracts match"
                  text={
                    q
                      ? `Nothing matches "${q}" in ${CONTRACT_FILTERS[filter].label.toLowerCase()}. Try a contract title or an account name.`
                      : `No contracts are in ${CONTRACT_FILTERS[filter].label.toLowerCase()} right now.`
                  }
                  onClear={() => {
                    setSearch("");
                    go({ filter: "all" });
                  }}
                />
              ) : (
                <DataTable
                  label="Contracts"
                  rows={result.rows}
                  columns={COLUMNS}
                  getRowId={(r) => r.id}
                  openId={opening}
                  onRowClick={(r) => open(r.id)}
                  sort={sort}
                  onSortChange={onSort}
                />
              )}
            </LoadingVeil>
          </div>
        )}
      </section>
    </>
  );
}
