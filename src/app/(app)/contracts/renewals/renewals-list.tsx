"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit } from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { SEVERITY_LABEL } from "@/modules/cases/types";
import { CONTRACT_STATUS_LABEL, type RenewalRow } from "@/modules/contracts/types";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";

import { ContractView } from "../contract-view";
import { CompactMoney, Day, type ContractState } from "../contracts-list";

const COLUMNS: Column<RenewalRow>[] = [
  {
    key: "title",
    header: "Contract",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-renewal-account className="block truncate">
          {r.accountName}
        </span>
        <span className="text-mute block truncate text-xs font-normal">{r.title}</span>
      </span>
    ),
  },
  {
    key: "mark",
    header: "Mark",
    cell: (r) => (
      <Pill strong={r.mark === 30} className="font-semibold">
        <span data-renewal-mark>{r.mark} days</span>
      </Pill>
    ),
  },
  {
    key: "cases",
    header: "Open cases",
    cell: (r) =>
      r.openCases?.length ? (
        <span
          className="flex flex-col gap-0.5 leading-tight"
          data-renewal-cases={r.openCases.length}
        >
          {r.openCases.slice(0, 2).map((c) => (
            <span key={c.id} className="block max-w-[220px] truncate text-xs">
              <b>{SEVERITY_LABEL[c.severity]}</b> {c.subject}
            </span>
          ))}
          {r.openCases.length > 2 && (
            <span className="text-mute text-xs">and {r.openCases.length - 2} more</span>
          )}
        </span>
      ) : (
        <span className="text-mute text-xs">None</span>
      ),
  },
  {
    key: "renewal",
    header: "Renewal",
    lowPriority: true,
    cell: (r) =>
      r.renewal ? (
        <Pill strong={r.renewal.status !== "DRAFT"}>{CONTRACT_STATUS_LABEL[r.renewal.status]}</Pill>
      ) : (
        <span className="text-mute text-xs font-normal">Not started</span>
      ),
  },
  {
    key: "lead",
    header: "Renewal lead",
    lowPriority: true,
    cell: (r) =>
      r.renewalLead ? (
        <Link
          href={`/leads?open=${r.renewalLead.id}`}
          onClick={(e) => e.stopPropagation()}
          data-renewal-lead={r.renewalLead.id}
          className="underline-offset-2 hover:underline"
        >
          <Pill>{LEAD_STATUS_LABEL[r.renewalLead.status]}</Pill>
        </Link>
      ) : (
        <span className="text-mute text-xs font-normal">None yet</span>
      ),
  },
  {
    key: "value",
    header: "Annual value",
    numeric: true,
    cell: (r) => <CompactMoney minor={r.annualValue} />,
  },
  {
    key: "ends",
    header: "Ends",
    numeric: true,
    cell: (r) => (
      <span className="leading-tight">
        <span className="block">
          <Day at={r.endDate} />
        </span>
        <span className="text-mute block text-xs font-normal">
          in {r.days} {r.days === 1 ? "day" : "days"}
        </span>
      </span>
    ),
  },
];

/** The renewals list (E7-06); a row opens the contract in the detail modal. */
export function RenewalsList({
  rows,
  openId,
  contract,
  canSend,
  canCreateDeals,
}: {
  rows: RenewalRow[];
  openId: string | null;
  contract: ContractState;
  canSend: boolean;
  canCreateDeals: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpenState] = useState(openId);
  const [pending, start] = useTransition();
  useEffect(() => setOpenState(openId), [openId]);
  const setOpen = (id: string | null) => {
    setOpenState(id);
    start(() => router.replace(id ? `${pathname}?open=${id}` : pathname, { scroll: false }));
  };
  const loading = pending && open !== openId;
  const current = contract && contract !== "error" && !loading ? contract : null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {rows.length === 0 ? (
          <EmptyState
            title="No renewals in the next 90 days"
            text="Signed and active contracts show here 90 days before they end, marked at 90, 60 and 30 days."
            actions={null}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-mute text-[13px]">
              {rows.length} {rows.length === 1 ? "contract ends" : "contracts end"} within 90 days,
              soonest first.
            </p>
            <DataTable
              label="Renewals"
              rows={rows}
              columns={COLUMNS}
              getRowId={(r) => r.id}
              openId={open}
              onRowClick={(r) => setOpen(r.id)}
            />
          </div>
        )}
      </section>
      <DockedDrawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={current?.title ?? "Contract"}
        subtitle={current ? `${current.accountName} · ${current.templateName}` : undefined}
      >
        {loading ? (
          <GhostRows count={4} />
        ) : contract === "error" ? (
          <ErrorState
            title="This contract didn't load"
            text="Try again in a moment."
            onRetry={() => router.refresh()}
          />
        ) : !current ? (
          <EmptyState
            title="Contract not available"
            text="It may have been removed, or it belongs to another team."
            actions={null}
          />
        ) : (
          <ContractView
            key={current.id}
            contract={current}
            canSend={canSend}
            canCreateDeals={canCreateDeals}
            onEdit={() => router.push(`/contracts?open=${current.id}`)}
            onOpen={(id) => (id ? router.push(`/contracts?open=${id}`) : setOpen(null))}
          />
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}
