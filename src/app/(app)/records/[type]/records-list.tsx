"use client";

// E22-03: one record type's page: its records with search and filters, and the modal that adds
// one or shows and changes one (`?open=new`, `?open=<id>`).

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { RecordForm } from "@/components/recordtypes/record-form";
import { RecordPanel } from "@/components/recordtypes/record-panel";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, useOpenParam } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { FilterBar } from "@/components/shared/filter-bar";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { Pill } from "@/components/shared/pills";
import { filterOptions, formatValue } from "@/modules/customfields/service";
import {
  filterableFields,
  hasLinks,
  recordListQuery,
  shownListColumns,
  type RecordFilter,
} from "@/modules/recordtypes/service";
import type { RecordListView, RecordRow } from "@/modules/recordtypes/types";

export function RecordsList({
  view,
  openId,
  open,
}: {
  view: RecordListView;
  openId: string | null;
  /** The record `?open=` names; "missing" when it is gone or not this user's to see. */
  open: RecordRow | "missing" | null;
}) {
  const { type, rows } = view;
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const [, setOpenId] = useOpenParam();
  const [pending, start] = useTransition();
  const one = type.nameOne.toLowerCase();
  const many = type.nameMany.toLowerCase();

  function go(next: { q?: string; page?: number; filter?: RecordFilter }) {
    const qs = recordListQuery({
      q: next.q ?? view.q,
      filter: next.filter ?? view.filter,
      // Searching or filtering starts again from the first page.
      page: next.page ?? 1,
    });
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }
  const refresh = () => router.refresh();

  const linked = (r: RecordRow) =>
    [
      r.account?.name,
      r.contact?.name !== r.account?.name ? r.contact?.name : null,
      r.opportunity?.name,
    ]
      .filter(Boolean)
      .join(" · ");
  // Page review: a column no row on the page has anything in is left out (an Address nobody
  // typed, Linked to when nothing is linked), so every column has something to read.
  const anyLinks = hasLinks(rows);
  const columns: Column<RecordRow>[] = [
    {
      key: "name",
      header: type.nameOne,
      cell: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpenId(r.id);
          }}
          className="text-left font-semibold underline-offset-2 hover:underline"
        >
          {r.name}
        </button>
      ),
    },
    ...(anyLinks
      ? [
          {
            key: "linked",
            header: "Linked to",
            cell: (r: RecordRow) => {
              const text = linked(r);
              const first = r.account ?? r.contact ?? r.opportunity;
              if (!text || !first) return <span className="text-mute">Not linked</span>;
              return (
                <span className="inline-flex max-w-full min-w-0 items-center gap-2">
                  {/* The name follows as text, so the avatar is not read out as well. */}
                  <span aria-hidden className="flex shrink-0">
                    <EntityAvatar name={first.name} size={24} className="bg-card" />
                  </span>
                  <span className="truncate">{text}</span>
                </span>
              );
            },
          },
        ]
      : []),
    ...shownListColumns(type.fields, rows).map((f): Column<RecordRow> => ({
      key: f.key,
      header: f.label,
      numeric: f.type === "NUMBER",
      lowPriority: true,
      cell: (r) => {
        const value = formatValue(f, r.values[f.key]);
        if (value === null) return <span className="text-mute">-</span>;
        // A field with a fixed set of answers (a site's Status) reads as a pill.
        return f.type === "SELECT" ? <Pill>{value}</Pill> : value;
      },
    })),
    {
      key: "updated",
      header: "Changed",
      lowPriority: true,
      cell: (r) => fmt.date(r.updatedAt),
    },
  ];

  const addButton = view.canAdd && (
    <AppButton icon={Plus} onClick={() => setOpenId("new")}>
      {`New ${one}`}
    </AppButton>
  );

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      {view.grandTotal === 0 ? (
        <EmptyState
          title={`No ${many} yet`}
          text={
            view.canAdd
              ? `Add your first ${one}. You can link it to the records you already keep.`
              : `${type.nameMany} your team adds show here.`
          }
          actions={addButton || null}
        />
      ) : (
        <>
          <FilterBar
            searchLabel={`Search ${many}`}
            searchPlaceholder={`Search ${many}`}
            search={view.q}
            onSearchChange={(q) => go({ q })}
            groups={filterableFields(type.fields).map((f) => ({
              key: f.key,
              label: f.label,
              options: filterOptions(f),
            }))}
            selected={view.filter}
            onSelectedChange={(key, values) => go({ filter: { ...view.filter, [key]: values } })}
            shown={view.total}
            total={view.grandTotal}
            onClearAll={() => go({ q: "", filter: {} })}
          >
            {addButton}
          </FilterBar>
          <LoadingVeil loading={pending} label={`Loading ${many}`}>
            {rows.length === 0 ? (
              <NoResults
                title={`No ${many} match`}
                text={
                  view.q
                    ? `Nothing matches "${view.q}". Check the spelling, or search by name.`
                    : `No ${one} matches these filters.`
                }
                onClear={() => go({ q: "", filter: {} })}
              />
            ) : (
              <DataTable
                label={type.nameMany}
                rows={rows}
                columns={columns}
                getRowId={(r) => r.id}
                openId={openId}
                onRowClick={(r) => setOpenId(r.id)}
              />
            )}
          </LoadingVeil>
          <Pagination
            page={view.page}
            pageCount={view.pages}
            onPageChange={(page) => go({ page })}
          />
        </>
      )}

      <DockedDrawer
        open={openId === "new" && view.canAdd}
        onClose={() => setOpenId(null)}
        title={`New ${one}`}
        record={false}
      >
        {openId === "new" && (
          <RecordForm
            type={type}
            onCancel={() => setOpenId(null)}
            onSaved={(id) => {
              setOpenId(id);
              refresh();
            }}
          />
        )}
      </DockedDrawer>
      <DockedDrawer
        open={!!openId && openId !== "new"}
        onClose={() => setOpenId(null)}
        title={open && open !== "missing" ? open.name : type.nameOne}
        subtitle={open && open !== "missing" ? type.nameOne : undefined}
      >
        {open === "missing" ? (
          <p className="text-mute text-sm">{`That ${one} isn't available. It may have been deleted.`}</p>
        ) : open ? (
          <RecordPanel
            key={open.id}
            type={type}
            record={open}
            onChanged={refresh}
            onDeleted={() => {
              setOpenId(null);
              refresh();
            }}
          />
        ) : null}
      </DockedDrawer>
    </section>
  );
}
