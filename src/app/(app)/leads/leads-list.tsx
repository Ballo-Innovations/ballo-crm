"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import {
  FillWithBrutus,
  FilledNote,
  FormChecks,
  readFields,
  useFill,
} from "@/components/assist/form-assist";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ExportCsvButton } from "@/components/shared/export-csv-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit, DrawerActions } from "@/components/shared/docked-drawer";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import {
  EmptyState,
  ErrorState,
  GhostRows,
  LoadingVeil,
  NoResults,
} from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { SectorName, useSectors } from "@/components/sectors/sectors-provider";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { leadHintsAction } from "@/modules/assist/actions";
import { leadChecks } from "@/modules/assist/service";
import { LEAD_FIELDS, type DuplicateHint, type LeadFields } from "@/modules/assist/types";
import { formatPhone } from "@/modules/accounts/phone";
import { convertLeadAction, createLeadAction, updateLeadAction } from "@/modules/pipeline/actions";
import { accountForConvert, leadAge, leadListToQuery } from "@/modules/pipeline/service";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { offeredSectors, sectorFilterOptions, sectorOptionLabel } from "@/modules/sectors/service";
import type { SectorOption } from "@/modules/sectors/types";
import {
  EDITABLE_LEAD_STATUSES,
  LEAD_CHANNELS,
  LEAD_STATUS_LABEL,
  WORKED_LEAD_STATUSES,
  LEAD_KIND_LABEL,
  type LeadListParams,
  type LeadListResult,
  type LeadRow,
} from "@/modules/pipeline/types";

import { ImportLeadsDialog } from "./import-leads-dialog";

/** The filters; the sector list is the organisation's own (E12-15). */
const groups = (sectors: readonly SectorOption[]): FilterGroup[] => [
  {
    key: "status",
    label: "Status",
    options: WORKED_LEAD_STATUSES.map((v) => ({ value: v, label: LEAD_STATUS_LABEL[v] })),
  },
  {
    key: "sector",
    label: "Sector",
    options: sectorFilterOptions(sectors),
  },
  {
    key: "channel",
    label: "Came in via",
    options: LEAD_CHANNELS.map((v) => ({ value: v, label: CHANNEL_LABEL[v] })),
  },
];

/** "Website form", "Email", ...: shown on leads that came in on their own (E9-09). */
function ChannelPill({ lead }: { lead: Pick<LeadRow, "channel"> }) {
  if (lead.channel === "MANUAL") return <span className="text-mute">By hand</span>;
  return <Pill>{CHANNEL_LABEL[lead.channel]}</Pill>;
}

const COLUMNS: Column<LeadRow>[] = [
  {
    key: "company",
    header: "Company",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-lead-company className="block truncate">
          {r.company}
        </span>
        <span className="text-mute block text-xs font-normal">{r.contactName}</span>
      </span>
    ),
  },
  {
    key: "status",
    header: "Status",
    cell: (r) => <Pill strong={r.status === "QUALIFIED"}>{LEAD_STATUS_LABEL[r.status]}</Pill>,
  },
  { key: "sector", header: "Sector", cell: (r) => <SectorName sector={r.sector} /> },
  {
    key: "channel",
    header: "Came in via",
    lowPriority: true,
    cell: (r) => <ChannelPill lead={r} />,
  },
  { key: "source", header: "Source", lowPriority: true, cell: (r) => r.source ?? "-" },
  { key: "owner", header: "Owner", lowPriority: true, cell: (r) => r.owner ?? "Unassigned" },
  {
    key: "age",
    header: "Age",
    numeric: true,
    cell: (r) => (
      <span title={new Date(r.createdAt).toLocaleString("en-GB")}>
        {leadAge(new Date(r.createdAt))}
      </span>
    ),
  },
];

export type LeadState = LeadRow | null | "error";

/** The leads list and its drawer (E1-01). All state lives in the URL. */
export function LeadsList({
  params,
  result,
  openId,
  lead,
  canCreate,
  canEdit,
  accounts,
  owners,
  fill = null,
}: {
  params: LeadListParams;
  result: LeadListResult;
  openId: string | null;
  lead: LeadState;
  canCreate: boolean;
  canEdit: boolean;
  accounts: { id: string; name: string }[];
  /** Users a manager or admin may assign; empty hides the Owner field. */
  owners: { id: string; name: string }[];
  /** Values from Brutus's confirm card for the new-lead form (E5-13). */
  fill?: Record<string, string> | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { options: sectors } = useSectors();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);

  function href(list: LeadListParams, open: string | null) {
    const query = leadListToQuery(list);
    if (open) query.open = open;
    const qs = new URLSearchParams(query).toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  // The latest list and drawer the user asked for, updated at once. Closing the drawer and
  // changing a filter are separate navigations; each must build on the other's newest value,
  // not on a render that is about to be replaced, or one undoes the other.
  const latest = useRef({ view: params, open: openId });
  const seen = useRef({ params, openId });
  if (seen.current.params !== params || seen.current.openId !== openId) {
    seen.current = { params, openId };
    latest.current = { view: params, open: openId };
  }
  function go(next: Partial<LeadListParams>, keepPage = false) {
    const base = latest.current.view;
    const merged = { ...base, ...next, page: keepPage ? (next.page ?? base.page) : 1 };
    latest.current = { ...latest.current, view: merged };
    const url = href(merged, latest.current.open);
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
    const url = href(latest.current.view, id);
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }
  const clearAll = () => go({ q: "", status: [], sector: [], channel: [] });
  const isNew = openView === "new";
  const loadingDrawer = drawerPending && openView !== openId;
  const current = !isNew && lead && lead !== "error" && !loadingDrawer ? lead : null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {result.grandTotal === 0 ? (
          <EmptyState
            title="No leads yet"
            text="Add the first one: a company, a contact and where they came from."
            actions={
              canCreate && (
                <>
                  <AppButton variant="hero" icon={Plus} onClick={() => setOpen("new")}>
                    Add lead
                  </AppButton>
                  <ImportLeadsDialog />
                </>
              )
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start gap-2">
              {/* basis 320px: on a phone the filters take the row and the button wraps below */}
              <div className="min-w-0 flex-[1_1_320px]">
                <FilterBar
                  searchLabel="Search leads"
                  searchPlaceholder="Search company, contact or email"
                  search={view.q}
                  onSearchChange={(q) => go({ q })}
                  groups={groups(sectors)}
                  selected={{
                    status: view.status,
                    sector: view.sector,
                    channel: view.channel ?? [],
                  }}
                  onSelectedChange={(key, values) => go({ [key]: values })}
                  shown={result.total}
                  total={result.grandTotal}
                  onClearAll={clearAll}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ExportCsvButton entity="leads" query={leadListToQuery(view)} />
                {canCreate && <ImportLeadsDialog />}
                {canCreate && (
                  <AppButton variant="hero" icon={Plus} onClick={() => setOpen("new")}>
                    Add lead
                  </AppButton>
                )}
              </div>
            </div>

            <LoadingVeil loading={pending} label="Loading leads">
              {result.total === 0 ? (
                <NoResults
                  title="No leads match"
                  text={
                    params.q
                      ? `Nothing matches "${params.q}" with these filters. Try a company, contact or email.`
                      : "No lead matches these filters."
                  }
                  onClear={clearAll}
                />
              ) : (
                <DataTable
                  label="Leads"
                  rows={result.rows}
                  columns={COLUMNS}
                  getRowId={(r) => r.id}
                  openId={openView}
                  onRowClick={(r) => setOpen(r.id)}
                  compact={!!openView}
                />
              )}
            </LoadingVeil>

            <Pagination
              page={result.page}
              pageCount={result.pageCount}
              onPageChange={(page) => go({ page }, true)}
            />
          </div>
        )}
      </section>

      <DockedDrawer
        open={!!openView}
        onClose={() => setOpen(null)}
        title={isNew ? "New lead" : (current?.company ?? "Lead")}
        subtitle={
          current ? `${current.contactName} · ${LEAD_STATUS_LABEL[current.status]}` : undefined
        }
      >
        {loadingDrawer ? (
          <GhostRows count={4} />
        ) : lead === "error" && !isNew ? (
          <ErrorState
            title="This lead didn't load"
            text="Try again in a moment."
            onRetry={() => router.refresh()}
          />
        ) : !isNew && !current ? (
          <EmptyState
            title="Lead not available"
            text="It may have been removed, or it belongs to another team."
            actions={null}
          />
        ) : canEdit ? (
          <LeadEditor
            key={openView ?? "none"}
            lead={current}
            accounts={accounts}
            owners={owners}
            fill={isNew ? fill : null}
            onDone={() => setOpen(null)}
            onConverted={(oppId) => router.push(`/pipeline?open=${oppId}`)}
          />
        ) : (
          current && <LeadDetails lead={current} />
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

function LeadDetails({ lead }: { lead: LeadRow }) {
  const rows: [string, React.ReactNode][] = [
    ["Contact", lead.contactName],
    ["Email", lead.email],
    ["Phone", lead.phone && formatPhone(lead.phone)],
    ["Sector", lead.sector && <SectorName sector={lead.sector} />],
    ["Came in via", CHANNEL_LABEL[lead.channel]],
    ["Kind", !lead.kind || lead.kind === "NEW_BUSINESS" ? null : LEAD_KIND_LABEL[lead.kind]],
    ["Account", lead.account?.name ?? null],
    ["Contract", lead.contract?.title ?? null],
    ["Source", lead.source],
    ["Owner", lead.owner ?? "Unassigned"],
    ["Notes", lead.notes],
  ];
  return (
    <dl className="grid gap-3 text-sm">
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k}>
            <dt className="text-mute text-xs">{k}</dt>
            <dd className="whitespace-pre-line">{v}</dd>
          </div>
        ))}
      {lead.convertedOpportunityId ? (
        <p className="text-sm">
          Converted.{" "}
          <a
            href={`/pipeline?open=${lead.convertedOpportunityId}`}
            className="font-semibold underline underline-offset-2"
          >
            Open the deal
          </a>
        </p>
      ) : (
        <p className="text-mute text-xs">Only the owner or a manager can change this lead.</p>
      )}
    </dl>
  );
}

const FIX_TOAST = "lead-form-errors";

const LEAD_LABELS: Record<string, string> = {
  company: "Company",
  contactName: "Contact name",
  email: "Email",
  phone: "Phone",
  source: "Source",
  sector: "Sector",
  notes: "Notes",
};

function LeadForm({
  lead,
  owners,
  fill = null,
  onDone,
  onCancel,
}: {
  lead: LeadRow | null;
  owners: { id: string; name: string }[];
  fill?: Record<string, string> | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const { options: sectors } = useSectors();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string>(lead?.status ?? "NEW");
  const [saving, startSaving] = useTransition();
  // Smart forms (E5-11 to E5-14), for a new lead only.
  const assist = !lead;
  const filler = useFill(form, LEAD_FIELDS);
  const [fields, setFields] = useState<LeadFields>({});
  const [duplicates, setDuplicates] = useState<DuplicateHint[]>([]);
  const company = fields.company ?? "";
  const email = fields.email ?? "";

  useEffect(() => {
    if (!assist) return;
    if (fill && Object.keys(fill).length) filler.apply(fill, "proposal");
    setFields(readFields(form.current, LEAD_FIELDS));
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The duplicate check, a moment after the company or email stops changing.
  useEffect(() => {
    if (!assist) return;
    if (company.trim().length < 3 && !email.includes("@")) {
      setDuplicates([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      leadHintsAction({ company, email }).then((res) => {
        if (live && res.ok) setDuplicates(res.data.duplicates);
      });
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [assist, company, email]);

  const checks = assist ? leadChecks(fields, duplicates) : [];

  function fixing(name: string) {
    if (!(name in errors)) return;
    setErrors((cur) => {
      const next = { ...cur };
      delete next[name];
      return next;
    });
    notify.dismiss(FIX_TOAST);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = {
      ...(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>),
      status,
    };
    startSaving(async () => {
      const res = lead ? await updateLeadAction(lead.id, input) : await createLeadAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(lead ? "Lead saved" : "Lead added");
        // The action revalidates /leads; its response carries the fresh list, so no refresh.
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) => {
        fixing(e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "");
        if (assist) setFields(readFields(form.current, LEAD_FIELDS));
      }}
      noValidate
      className="flex flex-col gap-1"
    >
      {assist && (
        <div className="flex flex-col gap-2 pb-1">
          <FillWithBrutus form="lead" onFill={(values, source) => filler.apply(values, source)} />
          <FilledNote filled={filler.filled} labels={LEAD_LABELS} onUndo={filler.undo} />
        </div>
      )}
      <PillField
        name="company"
        label="Company"
        defaultValue={lead?.company}
        error={errors.company}
        autoFocus={!lead}
      />
      <PillField
        name="contactName"
        label="Contact name"
        defaultValue={lead?.contactName}
        error={errors.contactName}
      />
      <PillField
        name="email"
        type="email"
        label="Email (optional)"
        defaultValue={lead?.email ?? ""}
        error={errors.email}
      />
      <PillField
        name="phone"
        type="tel"
        label="Phone (optional)"
        defaultValue={lead?.phone ? formatPhone(lead.phone) : ""}
        error={errors.phone}
      />
      <PillField
        name="source"
        label="Source (optional)"
        defaultValue={lead?.source ?? ""}
        error={errors.source}
      />

      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.sector && "text-danger")}>
          Sector (optional)
        </span>
        <select
          name="sector"
          defaultValue={lead?.sector ?? ""}
          className={cn(
            "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none",
            errors.sector && "border-danger",
          )}
        >
          <option value="">Not set</option>
          {offeredSectors(sectors, lead?.sector).map((s) => (
            <option key={s.key} value={s.key}>
              {sectorOptionLabel(s)}
            </option>
          ))}
        </select>
        {errors.sector && <span className="text-danger pl-1 text-xs">{errors.sector}</span>}
      </label>

      {owners.length > 0 && (
        <label className="flex flex-col gap-1.5 pt-3">
          <span className={cn("text-[13px] font-semibold", errors.ownerId && "text-danger")}>
            Owner
          </span>
          <select
            name="ownerId"
            defaultValue={lead?.ownerId ?? ""}
            onChange={() => fixing("ownerId")}
            className={cn(
              "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none",
              errors.ownerId && "border-danger",
            )}
          >
            <option value="">Unassigned (in the pool)</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {errors.ownerId && <span className="text-danger pl-1 text-xs">{errors.ownerId}</span>}
        </label>
      )}

      <div role="radiogroup" aria-label="Status" className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.status && "text-danger")}>
          Status
        </span>
        <div className="flex flex-wrap gap-1.5">
          {EDITABLE_LEAD_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => {
                setStatus(s);
                fixing("status");
              }}
              className={cn(
                "h-9 rounded-full px-3.5 text-sm font-semibold transition-colors",
                status === s ? "bg-ink text-shell" : "bg-soft hover:bg-line",
              )}
            >
              {LEAD_STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        {errors.status && <span className="text-danger pl-1 text-xs">{errors.status}</span>}
      </div>

      <label className="flex flex-col gap-1.5 pt-3">
        <span className="text-[13px] font-semibold">Notes (optional)</span>
        <textarea
          name="notes"
          rows={3}
          defaultValue={lead?.notes ?? ""}
          className="bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none"
        />
      </label>

      {assist && <FormChecks checks={checks} />}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" variant="primary" loading={saving}>
          {saving ? "Saving…" : "Save lead"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}

/** An existing lead's drawer: edit it, or convert it to an account and a deal (E1-02). */
function LeadEditor({
  lead,
  accounts,
  owners,
  fill = null,
  onDone,
  onConverted,
}: {
  lead: LeadRow | null;
  accounts: { id: string; name: string }[];
  owners: { id: string; name: string }[];
  fill?: Record<string, string> | null;
  onDone: () => void;
  onConverted: (opportunityId: string) => void;
}) {
  const [converting, setConverting] = useState(false);
  if (!lead) {
    return <LeadForm lead={null} owners={owners} fill={fill} onDone={onDone} onCancel={onDone} />;
  }
  if (converting) {
    return (
      <ConvertForm
        lead={lead}
        accounts={accounts}
        onConverted={onConverted}
        onCancel={() => setConverting(false)}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <AppButton variant="hero" onClick={() => setConverting(true)}>
        Convert to opportunity
      </AppButton>
      {lead.channel !== "MANUAL" && (
        <p className="text-mute flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="whitespace-nowrap">Came in via</span>
          <ChannelPill lead={lead} />
          <span>Their message is in the notes.</span>
        </p>
      )}
      <LeadForm lead={lead} owners={owners} onDone={onDone} onCancel={onDone} />
    </div>
  );
}

const CONVERT_TOAST = "convert-form-errors";

/** UX flow 1: pick or create the account, then the deal; it lands in Qualify. */
function ConvertForm({
  lead,
  accounts,
  onConverted,
  onCancel,
}: {
  lead: LeadRow;
  accounts: { id: string; name: string }[];
  onConverted: (opportunityId: string) => void;
  onCancel: () => void;
}) {
  const { options: sectors } = useSectors();
  const match = accounts.find((a) => a.name.toLowerCase() === lead.company.toLowerCase());
  const [target, setTarget] = useState<"new" | "existing">(match ? "existing" : "new");
  // A renewal, expansion or win-back lead converts onto its own account without asking (E13-03).
  const kind = lead.kind ?? "NEW_BUSINESS";
  const fixedAccount = accountForConvert({ kind, accountId: lead.accountId ?? null });
  const dealName =
    kind === "RENEWAL" && lead.contract
      ? `Renewal: ${lead.contract.title}`.slice(0, 120)
      : lead.company;
  const dealAmount =
    kind === "RENEWAL" && lead.contract ? String(lead.contract.annualValue / 100) : undefined;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const selectClass =
    "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      accountId: fixedAccount ?? (target === "existing" ? String(fd.get("accountId") ?? "") : ""),
      sector: !fixedAccount && target === "new" ? String(fd.get("sector") ?? "") : "",
      name: String(fd.get("name") ?? ""),
      amount: String(fd.get("amount") ?? ""),
      closeDate: String(fd.get("closeDate") ?? ""),
      productCodes: String(fd.get("productCodes") ?? ""),
    };
    if (!fixedAccount && target === "existing" && !input.accountId) {
      setErrors({ accountId: "Pick the account." });
      return;
    }
    startSaving(async () => {
      const res = await convertLeadAction(lead.id, input);
      if (res.ok) {
        notify.dismiss(CONVERT_TOAST);
        notify.success("Lead converted. The deal is in Qualify.");
        onConverted(res.data.opportunityId);
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) notify.error("Fix the highlighted fields", { id: CONVERT_TOAST });
      else notify.error(res.error.message);
    });
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Convert lead" className="flex flex-col gap-1">
      <p className="text-mute text-sm">
        {lead.contactName} becomes a contact at the account, and the deal starts in Qualify.
      </p>
      {fixedAccount ? (
        <div className="flex flex-col gap-1.5 pt-3">
          <span className="text-[13px] font-semibold">Account</span>
          <p className="border-ink bg-soft rounded-2xl border px-4 py-3 text-sm font-semibold">
            {LEAD_KIND_LABEL[kind]} on {lead.account?.name ?? lead.company}
            {lead.contract && (
              <span className="text-mute block text-xs font-normal">
                Contract: {lead.contract.title}
              </span>
            )}
          </p>
        </div>
      ) : (
        <>
          <div role="radiogroup" aria-label="Account" className="flex flex-col gap-1.5 pt-3">
            <span className="text-[13px] font-semibold">Account</span>
            {(
              [
                ["new", `New account: ${lead.company}`],
                ["existing", "An existing account"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={target === v}
                onClick={() => setTarget(v)}
                className={cn(
                  "rounded-2xl border px-4 py-3 text-left text-sm transition-colors",
                  target === v
                    ? "border-ink bg-soft font-semibold"
                    : "border-line hover:border-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {target === "existing" ? (
            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.accountId && "text-danger")}>
                Which account
              </span>
              <select
                name="accountId"
                defaultValue={match?.id ?? ""}
                className={cn(selectClass, errors.accountId && "border-danger")}
              >
                <option value="">Pick the account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {errors.accountId && (
                <span className="text-danger pl-1 text-xs">{errors.accountId}</span>
              )}
            </label>
          ) : (
            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.sector && "text-danger")}>
                Sector
              </span>
              <select
                name="sector"
                defaultValue={lead.sector ?? ""}
                className={cn(selectClass, errors.sector && "border-danger")}
              >
                <option value="">Pick a sector</option>
                {offeredSectors(sectors, lead.sector).map((s) => (
                  <option key={s.key} value={s.key}>
                    {sectorOptionLabel(s)}
                  </option>
                ))}
              </select>
              {errors.sector && <span className="text-danger pl-1 text-xs">{errors.sector}</span>}
            </label>
          )}
        </>
      )}
      <PillField name="name" label="Deal name" defaultValue={dealName} error={errors.name} />
      <PillField
        name="amount"
        inputMode="decimal"
        label="Annual value (K)"
        defaultValue={dealAmount}
        error={errors.amount}
      />
      <PillField name="closeDate" type="date" label="Expected close" error={errors.closeDate} />
      <PillField
        name="productCodes"
        label="Products (optional, comma separated)"
        error={errors.productCodes}
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          Convert
        </AppButton>
      </DrawerActions>
    </form>
  );
}
