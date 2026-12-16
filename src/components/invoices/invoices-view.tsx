"use client";

// E21-16: the Invoices page. What is owed, overdue and paid, then the list with search and a
// status filter. `?open=new` raises one, `?open=<id>` shows one.

import { useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CircleCheck, Clock, FileText, Plus, Receipt } from "lucide-react";

import { ExportMenu } from "@/components/shared/export-menu";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, useOpenParam } from "@/components/shared/docked-drawer";
import { FiguresRow, type QuietNote } from "@/components/shared/figures-row";
import { FilterBar } from "@/components/shared/filter-bar";
import { KpiCard } from "@/components/shared/kpi-card";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  INVOICE_STATE_LABEL,
  invoiceFiguresWithData,
  quietInvoicesLine,
} from "@/modules/invoices/service";
import {
  INVOICE_FILTERS,
  INVOICE_FILTER_LABEL,
  type InvoiceDetail,
  type InvoiceFilter,
  type InvoiceRow,
  type InvoiceSources,
  type InvoicesView as View,
} from "@/modules/invoices/types";

import { InvoiceForm } from "./invoice-form";
import { InvoicePanel } from "./invoice-panel";

export function InvoicesView({
  view,
  sources,
  mobileMoney,
  openId,
  open,
}: {
  view: View;
  /** What a new invoice can be raised from; loaded only while the form is open. */
  sources: InvoiceSources | null;
  mobileMoney: boolean;
  openId: string | null;
  /** The invoice `?open=` names; "missing" when it is gone or not this user's to see. */
  open: InvoiceDetail | "missing" | null;
}) {
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const [, setOpenId] = useOpenParam();
  const [pending, start] = useTransition();

  function href(next: { q?: string; filter?: InvoiceFilter; page?: number }) {
    const qs = new URLSearchParams();
    const q = next.q ?? view.q;
    const filter = next.filter ?? view.filter;
    if (q) qs.set("q", q);
    if (filter !== "all") qs.set("filter", filter);
    if (next.page && next.page > 1) qs.set("page", String(next.page));
    const s = qs.toString();
    return s ? `${pathname}?${s}` : pathname;
  }
  const go = (next: Parameters<typeof href>[0]) =>
    start(() => router.replace(href(next), { scroll: false }));
  const refresh = () => router.refresh();

  const columns: Column<InvoiceRow>[] = [
    {
      key: "number",
      header: "Invoice",
      cell: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpenId(r.id);
          }}
          className="text-left font-semibold underline-offset-2 hover:underline"
        >
          {r.number}
        </button>
      ),
    },
    { key: "for", header: "For", cell: (r) => r.account.name },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <Pill strong={r.state === "PAID" || r.state === "OVERDUE"}>
          {INVOICE_STATE_LABEL[r.state]}
        </Pill>
      ),
    },
    {
      key: "due",
      header: "Due",
      cell: (r) => (
        <>
          {fmt.day(r.dueDate, { year: true })}
          {r.daysOverdue > 0 && (
            <span className="text-mute">{` · ${r.daysOverdue} ${r.daysOverdue === 1 ? "day" : "days"} late`}</span>
          )}
        </>
      ),
    },
    { key: "total", header: "Total", numeric: true, cell: (r) => fmt.money(r.total) },
    {
      key: "owing",
      header: "Owing",
      numeric: true,
      lowPriority: true,
      cell: (r) =>
        r.status === "SENT" ? (
          fmt.money(r.total - r.amountPaid)
        ) : (
          <span className="text-mute">-</span>
        ),
    },
    {
      key: "source",
      header: "Raised from",
      lowPriority: true,
      cell: (r) => r.source ?? <span className="text-mute">By hand</span>,
    },
  ];

  const t = view.totals;
  // Page review: a figure with nothing to show is said in words, with what comes next.
  const figures = invoiceFiguresWithData(t);
  const cards = {
    owed: (
      <KpiCard
        icon={Receipt}
        value={fmt.moneyCompact(t.outstanding.amount)}
        label={`Owed on ${t.outstanding.count} sent`}
        highlight
      />
    ),
    overdue: (
      <KpiCard
        icon={Clock}
        value={fmt.moneyCompact(t.overdue.amount)}
        label={`Overdue on ${t.overdue.count}`}
      />
    ),
    paid: (
      <KpiCard
        icon={CircleCheck}
        value={fmt.moneyCompact(t.paidThisMonth)}
        label="Paid this month"
      />
    ),
    drafts: <KpiCard icon={FileText} value={String(t.drafts)} label="Drafts not sent yet" />,
  };
  const line = quietInvoicesLine(t);
  const next = view.next;
  const quiet: QuietNote | null = !line
    ? null
    : next
      ? {
          line,
          detail: `Next due ${fmt.day(next.dueDate, { year: true })}: ${next.number}, ${fmt.money(next.owing)} from ${next.account}`,
          action: (
            <AppButton
              variant="secondary"
              size="sm"
              aria-label={`Open ${next.number}`}
              onClick={() => setOpenId(next.id)}
            >
              Open
            </AppButton>
          ),
        }
      : t.drafts > 0
        ? {
            line,
            detail: "A draft is not owed until it is sent.",
            action: (
              <AppButton
                variant="secondary"
                size="sm"
                onClick={() => go({ filter: "draft", q: "", page: 1 })}
              >
                Show drafts
              </AppButton>
            ),
          }
        : {
            line,
            detail:
              view.canAdd && t.outstanding.count === 0
                ? "Raise the next one from an accepted quote or a signed contract."
                : undefined,
          };
  const addButton = view.canAdd && (
    <AppButton icon={Plus} onClick={() => setOpenId("new")}>
      New invoice
    </AppButton>
  );
  const exportParams: Record<string, string> = {
    ...(view.q ? { q: view.q } : {}),
    ...(view.filter !== "all" ? { filter: view.filter } : {}),
  };

  return (
    <>
      {/* First use: nothing to count and nothing listed. The empty state below says what to do. */}
      {view.grandTotal > 0 && (
        <FiguresRow
          label="Invoice figures"
          cards={figures.map((key) => ({ key, card: cards[key] }))}
          quiet={quiet}
        />
      )}
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        {view.grandTotal === 0 ? (
          <EmptyState
            title="No invoices yet"
            text={
              view.canAdd
                ? "Raise one from an accepted quote or a signed contract, or type the lines yourself."
                : "Invoices your team raises show here."
            }
            actions={addButton || null}
          />
        ) : (
          <>
            <nav
              aria-label="Invoice status"
              className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
            >
              {INVOICE_FILTERS.map((f) => (
                <Link
                  key={f}
                  href={href({ filter: f, page: 1 })}
                  scroll={false}
                  aria-current={view.filter === f ? "page" : undefined}
                  className={cn(
                    "grid h-9 shrink-0 place-items-center rounded-full px-4 text-[13px] font-semibold transition-colors",
                    view.filter === f ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {INVOICE_FILTER_LABEL[f]}
                </Link>
              ))}
            </nav>
            <FilterBar
              searchLabel="Search invoices"
              searchPlaceholder="Search by number or name"
              search={view.q}
              onSearchChange={(q) => go({ q })}
              groups={[]}
              selected={{}}
              onSelectedChange={() => undefined}
              shown={view.total}
              total={view.grandTotal}
              onClearAll={() => go({ q: "", filter: "all" })}
            >
              <ExportMenu
                path="/invoices/export"
                params={exportParams}
                note="Sent and paid invoices, line by line"
              />
              {addButton}
            </FilterBar>
            <LoadingVeil loading={pending} label="Loading invoices">
              {view.rows.length === 0 ? (
                <NoResults
                  title="No invoices match"
                  text={
                    view.q
                      ? `Nothing matches "${view.q}". Check the spelling, or search by invoice number.`
                      : `No invoices are ${INVOICE_FILTER_LABEL[view.filter].toLowerCase()} right now.`
                  }
                  onClear={() => go({ q: "", filter: "all" })}
                />
              ) : (
                <DataTable
                  label="Invoices"
                  rows={view.rows}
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
      </section>

      <DockedDrawer
        open={openId === "new" && view.canAdd}
        onClose={() => setOpenId(null)}
        title="New invoice"
        record={false}
      >
        {openId === "new" && sources && (
          <InvoiceForm
            sources={sources}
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
        title={open && open !== "missing" ? `Invoice ${open.number}` : "Invoice"}
        subtitle={open && open !== "missing" ? open.account.name : undefined}
      >
        {open === "missing" ? (
          <p className="text-mute text-sm">
            That invoice isn&apos;t available. It may have been deleted.
          </p>
        ) : open ? (
          <InvoicePanel
            key={`${open.id}-${open.status}-${open.amountPaid}`}
            invoice={open}
            mobileMoney={mobileMoney}
            onChanged={refresh}
            onDeleted={() => {
              setOpenId(null);
              refresh();
            }}
          />
        ) : null}
      </DockedDrawer>
    </>
  );
}
