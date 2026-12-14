"use client";

// E21-15: the Payments page. Totals, then what is expected (pledges or recurring payments) or
// what has come in, with search. `?open=new` adds one, `?open=pay` takes a payment,
// `?open=<id>` shows one. `?account=<id>` narrows everything to one account's statement.

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CalendarClock, Clock, Download, Plus, Smartphone, Wallet, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useIndustry } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, useOpenParam } from "@/components/shared/docked-drawer";
import { FilterBar } from "@/components/shared/filter-bar";
import { KpiCard } from "@/components/shared/kpi-card";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { deleteManualPaymentAction } from "@/modules/payments/actions";
import {
  FREQUENCY_SUFFIX,
  MOBILE_MONEY,
  PAYMENT_STATUS_LABEL,
  PLEDGE_STATUS_LABEL,
  methodLabel,
  scheduleWords,
} from "@/modules/payments/service";
import type {
  PaymentRow,
  PaymentsTab,
  PaymentsView as View,
  PledgeDetail,
  PledgeRow,
} from "@/modules/payments/types";

import { PaymentForm } from "./payment-form";
import { PledgeForm } from "./pledge-form";
import { PledgePanel } from "./pledge-panel";

const DUE_LABEL = { none: "", upcoming: "", due: "Due", overdue: "Overdue" } as const;

export function PaymentsView({
  view,
  openId,
  open,
}: {
  view: View;
  openId: string | null;
  /** The pledge `?open=` names; "missing" when it is gone or not this user's to see. */
  open: PledgeDetail | "missing" | null;
}) {
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const [, setOpenId] = useOpenParam();
  const [pending, start] = useTransition();
  const [removing, setRemoving] = useState<PaymentRow | null>(null);
  const [busy, startRemove] = useTransition();
  const words = scheduleWords(useIndustry().pack);
  const account = view.statement?.account ?? null;

  function href(next: { tab?: PaymentsTab; q?: string; page?: number; account?: string | null }) {
    const qs = new URLSearchParams();
    const tab = next.tab ?? view.tab;
    const q = next.q ?? view.q;
    const acc = next.account === undefined ? account?.id : next.account;
    if (tab !== "pledges") qs.set("tab", tab);
    if (q) qs.set("q", q);
    if (acc) qs.set("account", acc);
    if (next.page && next.page > 1) qs.set("page", String(next.page));
    const s = qs.toString();
    return s ? `${pathname}?${s}` : pathname;
  }
  const go = (next: Parameters<typeof href>[0]) =>
    start(() => router.replace(href(next), { scroll: false }));
  const refresh = () => router.refresh();

  function remove() {
    if (!removing) return;
    startRemove(async () => {
      const res = await deleteManualPaymentAction(removing.id).catch(() => null);
      setRemoving(null);
      if (res?.ok) {
        notify.success("Payment removed");
        refresh();
      } else notify.error(res?.error.message ?? "That wasn't removed. Try again.");
    });
  }

  const pledgeColumns: Column<PledgeRow>[] = [
    {
      key: "purpose",
      header: "For",
      cell: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpenId(r.id);
          }}
          className="text-left font-semibold underline-offset-2 hover:underline"
        >
          {r.purpose}
        </button>
      ),
    },
    { key: "from", header: "From", cell: (r) => r.account.name },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (r) => (
        <>
          {fmt.money(r.amount)}
          <span className="text-mute font-normal">{` ${FREQUENCY_SUFFIX[r.frequency]}`}</span>
        </>
      ),
    },
    {
      key: "due",
      header: "Next due",
      cell: (r) =>
        r.nextDueAt ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            {fmt.day(r.nextDueAt, { year: true })}
            {DUE_LABEL[r.due] && <Pill strong={r.due === "overdue"}>{DUE_LABEL[r.due]}</Pill>}
          </span>
        ) : (
          <span className="text-mute">-</span>
        ),
    },
    {
      key: "paid",
      header: "Paid so far",
      numeric: true,
      lowPriority: true,
      cell: (r) => fmt.money(r.paid),
    },
    {
      key: "status",
      header: "Status",
      lowPriority: true,
      cell: (r) => <Pill strong={r.status === "ACTIVE"}>{PLEDGE_STATUS_LABEL[r.status]}</Pill>,
    },
  ];

  const paymentColumns: Column<PaymentRow>[] = [
    {
      key: "date",
      header: "Date",
      cell: (r) => (
        <span className="font-semibold">{fmt.day(r.paidAt ?? r.createdAt, { year: true })}</span>
      ),
    },
    { key: "from", header: "From", cell: (r) => r.account.name },
    { key: "purpose", header: "For", cell: (r) => r.purpose },
    { key: "amount", header: "Amount", numeric: true, cell: (r) => fmt.money(r.amount) },
    { key: "method", header: "Method", lowPriority: true, cell: (r) => methodLabel(r.method) },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <span title={r.failureReason ?? undefined}>
          <Pill strong={r.status === "PAID"}>{PAYMENT_STATUS_LABEL[r.status]}</Pill>
        </span>
      ),
    },
    {
      key: "receipt",
      header: "Receipt",
      lowPriority: true,
      cell: (r) => r.receiptNumber ?? <span className="text-mute">-</span>,
    },
  ];

  const t = view.totals;
  const empty = view.total === 0 && !view.q;
  const tabs: [PaymentsTab, string][] = [
    ["pledges", words.tab],
    ["payments", "Received"],
  ];
  const actions = view.canAdd && (
    <>
      <AppButton icon={Wallet} onClick={() => setOpenId("pay")}>
        Take a payment
      </AppButton>
      <AppButton variant="secondary" icon={Plus} onClick={() => setOpenId("new")}>
        {`New ${words.one}`}
      </AppButton>
    </>
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          icon={Wallet}
          value={fmt.moneyCompact(t.collectedThisMonth)}
          label={`Collected this month (${fmt.moneyCompact(t.collectedLastMonth)} last month)`}
          highlight
        />
        <KpiCard
          icon={CalendarClock}
          value={fmt.moneyCompact(t.dueThisMonth.amount)}
          label={`Still due this month, from ${t.dueThisMonth.count}`}
        />
        <KpiCard
          icon={Clock}
          value={fmt.moneyCompact(t.overdue.amount)}
          label={`Overdue, from ${t.overdue.count}`}
        />
        <KpiCard
          icon={Smartphone}
          value={String(t.pending.count)}
          label="Waiting for approval on a phone"
        />
      </div>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        {account && (
          <div className="bg-soft flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-3">
            <p className="text-sm">
              <span className="font-semibold">{`Statement for ${account.name}`}</span>
              <span className="text-mute">{` · Paid ${fmt.money(view.statement!.paid)}${view.statement!.pending ? ` · Waiting ${fmt.money(view.statement!.pending)}` : ""}`}</span>
            </p>
            <AppButton variant="tertiary" size="sm" icon={X} onClick={() => go({ account: null })}>
              Show everyone
            </AppButton>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Payments views" className="bg-soft flex rounded-full p-1">
            {tabs.map(([key, label]) => (
              <Link
                key={key}
                href={href({ tab: key, q: "", page: 1 })}
                aria-current={view.tab === key ? "page" : undefined}
                scroll={false}
                className={cn(
                  "grid h-9 place-items-center rounded-full px-4 text-[13px] font-semibold transition-colors",
                  view.tab === key ? "bg-ink text-shell" : "hover:bg-line",
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap gap-2">{actions}</div>
        </div>
        {empty ? (
          <EmptyState
            title={view.tab === "pledges" ? `No ${words.many} yet` : "No payments yet"}
            text={
              view.tab === "pledges"
                ? `Add a ${words.one} to see what is due and when, and to request it by mobile money.`
                : "Payments you take or record show here, each with a receipt number."
            }
            actions={actions || null}
          />
        ) : (
          <>
            <FilterBar
              searchLabel="Search payments"
              searchPlaceholder="Search by name or what it is for"
              search={view.q}
              onSearchChange={(q) => go({ q })}
              groups={[]}
              selected={{}}
              onSelectedChange={() => undefined}
              shown={view.pledges.length + view.payments.length}
              total={view.total}
              onClearAll={() => go({ q: "" })}
            >
              {view.tab === "payments" && (
                <a
                  href={`/payments/export?${new URLSearchParams({
                    ...(view.q ? { q: view.q } : {}),
                    ...(account ? { account: account.id } : {}),
                  }).toString()}`}
                  className="bg-soft hover:bg-line inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold"
                >
                  <Download aria-hidden className="size-4" />
                  Export CSV
                </a>
              )}
            </FilterBar>
            <LoadingVeil loading={pending} label="Loading payments">
              {view.total === 0 ? (
                <NoResults
                  title="Nothing matches"
                  text={`Nothing matches "${view.q}". Check the spelling, or search by name.`}
                  onClear={() => go({ q: "" })}
                />
              ) : view.tab === "pledges" ? (
                <DataTable
                  label={words.tab}
                  rows={view.pledges}
                  columns={pledgeColumns}
                  getRowId={(r) => r.id}
                  openId={openId}
                  onRowClick={(r) => setOpenId(r.id)}
                />
              ) : (
                <DataTable
                  label="Payments received"
                  rows={view.payments}
                  columns={paymentColumns}
                  getRowId={(r) => r.id}
                  rowActions={
                    view.canAdd
                      ? [
                          {
                            label: "Remove",
                            danger: true,
                            onSelect: (r: PaymentRow) =>
                              r.method === MOBILE_MONEY
                                ? notify.error(
                                    "A mobile money payment is the provider's record and cannot be removed here.",
                                  )
                                : setRemoving(r),
                          },
                        ]
                      : undefined
                  }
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
        title={`New ${words.one}`}
        record={false}
      >
        {openId === "new" && (
          <PledgeForm
            mobileMoney={view.mobileMoney}
            onCancel={() => setOpenId(null)}
            onSaved={(id) => {
              setOpenId(id);
              refresh();
            }}
          />
        )}
      </DockedDrawer>
      <DockedDrawer
        open={openId === "pay" && view.canAdd}
        onClose={() => {
          setOpenId(null);
          refresh();
        }}
        title="Take a payment"
        record={false}
      >
        {openId === "pay" && (
          <PaymentForm
            target={{ kind: "account" }}
            mobileMoney={view.mobileMoney}
            onCancel={() => setOpenId(null)}
            onDone={() => {
              setOpenId(null);
              refresh();
            }}
          />
        )}
      </DockedDrawer>
      <DockedDrawer
        open={!!openId && openId !== "new" && openId !== "pay"}
        onClose={() => setOpenId(null)}
        title={open && open !== "missing" ? open.purpose : "Payment"}
        subtitle={open && open !== "missing" ? open.account.name : undefined}
      >
        {open === "missing" ? (
          <p className="text-mute text-sm">{`That ${words.one} isn't available. It may have been deleted.`}</p>
        ) : open ? (
          <PledgePanel
            key={open.id}
            pledge={open}
            mobileMoney={view.mobileMoney}
            onChanged={refresh}
            onDeleted={() => {
              setOpenId(null);
              refresh();
            }}
          />
        ) : null}
      </DockedDrawer>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this payment?"
        description={
          removing
            ? `${fmt.money(removing.amount)} from ${removing.account.name}${removing.receiptNumber ? `, receipt ${removing.receiptNumber}` : ""}. Use this only for a payment recorded by mistake.`
            : ""
        }
        actionLabel="Remove"
        destructive
        busy={busy}
        onConfirm={remove}
      />
    </>
  );
}
