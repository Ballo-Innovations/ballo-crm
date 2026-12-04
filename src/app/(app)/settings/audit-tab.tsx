"use client";

import { Fragment, useState, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";

import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import { EmptyState, ErrorState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { auditToQuery, diffRows } from "@/modules/cims/service";
import type { AuditParams, AuditResult, AuditRow } from "@/modules/cims/types";

const show = (v: unknown) =>
  v === null || v === undefined ? "-" : typeof v === "object" ? JSON.stringify(v) : String(v);

/** Settings, Audit log (E8-02): newest first, filters in the URL, rows expand to the diff. */
export function AuditTab({
  params,
  result,
}: {
  params: AuditParams;
  result: AuditResult | "error";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [openRow, setOpenRow] = useState<string | null>(null);

  function go(next: Partial<AuditParams>, keepPage = false) {
    const merged = { ...params, ...next, page: keepPage ? (next.page ?? params.page) : 1 };
    const qs = new URLSearchParams({ tab: "audit", ...auditToQuery(merged) }).toString();
    start(() => router.replace(`/settings?${qs}`, { scroll: false }));
  }

  if (result === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the audit log" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const groups: FilterGroup[] = [
    {
      key: "entity",
      label: "Record",
      options: result.entities.map((e) => ({ value: e, label: e })),
    },
    {
      key: "actor",
      label: "Who",
      options: result.actors.map((a) => ({ value: a.id, label: a.name })),
    },
  ];
  const filtered = !!(
    params.q ||
    params.entity.length ||
    params.actor.length ||
    params.from ||
    params.to
  );
  const clear = () => go({ q: "", entity: [], actor: [], from: null, to: null });

  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
      <FilterBar
        searchLabel="Search the audit log by record id"
        searchPlaceholder="Record id"
        search={params.q}
        onSearchChange={(q) => go({ q })}
        groups={groups}
        selected={{ entity: params.entity, actor: params.actor }}
        onSelectedChange={(key, values) => go({ [key]: values })}
        shown={result.rows.length}
        total={result.total}
        onClearAll={clear}
      >
        <label className="bg-soft flex h-10 items-center gap-2 rounded-full px-4 text-sm">
          <span className="text-mute">From</span>
          <input
            type="date"
            aria-label="From date"
            value={params.from ?? ""}
            onChange={(e) => go({ from: e.target.value || null })}
            className="bg-transparent outline-none"
          />
        </label>
        <label className="bg-soft flex h-10 items-center gap-2 rounded-full px-4 text-sm">
          <span className="text-mute">To</span>
          <input
            type="date"
            aria-label="To date"
            value={params.to ?? ""}
            onChange={(e) => go({ to: e.target.value || null })}
            className="bg-transparent outline-none"
          />
        </label>
      </FilterBar>

      {result.total === 0 ? (
        filtered ? (
          <NoResults
            title="No changes match"
            text="Try a wider date range, or clear the filters."
            onClear={clear}
          />
        ) : (
          <EmptyState
            title="Nothing audited yet"
            text="Every create, change, export and erase appears here."
            actions={null}
          />
        )
      ) : (
        <LoadingVeil loading={pending} label="Loading the audit log">
          <ul aria-label="Audit log" className="flex flex-col gap-1.5">
            {result.rows.map((r) => (
              <AuditItem
                key={r.id}
                row={r}
                open={openRow === r.id}
                onToggle={() => setOpenRow(openRow === r.id ? null : r.id)}
              />
            ))}
          </ul>
          <Pagination
            page={result.page}
            pageCount={result.pageCount}
            onPageChange={(page) => go({ page }, true)}
          />
        </LoadingVeil>
      )}
    </section>
  );
}

function AuditItem({
  row,
  open,
  onToggle,
}: {
  row: AuditRow;
  open: boolean;
  onToggle: () => void;
}) {
  const fmt = useFormat();
  const diff = diffRows(row.before, row.after);
  return (
    <li className="bg-soft rounded-2xl">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm"
      >
        <Pill strong={row.action === "ERASE" || row.action === "DELETE"}>{row.action}</Pill>
        <span className="min-w-0 flex-1">
          <span data-audit-entity className="block truncate font-semibold">
            {row.entity} <span className="text-mute font-normal">{row.entityId}</span>
          </span>
          <span className="text-mute block truncate text-xs">
            {row.actor ?? "System"} · {fmt.dateTime(row.at)}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div className="px-4 pb-4">
          {diff.length ? (
            <table className="w-full table-fixed text-left text-xs">
              <thead className="text-mute">
                <tr>
                  <th className="w-1/4 py-1 font-semibold">Field</th>
                  <th className="py-1 font-semibold">Before</th>
                  <th className="py-1 font-semibold">After</th>
                </tr>
              </thead>
              <tbody>
                {diff.map((d) => (
                  <Fragment key={d.field}>
                    <tr className="border-line border-t align-top">
                      <td className="py-1.5 pr-2 font-medium break-words">{d.field}</td>
                      <td className="py-1.5 pr-2 break-words">{show(d.before)}</td>
                      <td className="py-1.5 break-words">{show(d.after)}</td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-mute text-xs">No field values recorded for this action.</p>
          )}
        </div>
      )}
    </li>
  );
}
