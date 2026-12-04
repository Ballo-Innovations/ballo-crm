"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FileSignature, Plus, Repeat, Search, Wallet } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column, type TableSort } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit } from "@/components/shared/docked-drawer";
import {
  EmptyState,
  ErrorState,
  GhostRows,
  LoadingVeil,
  NoResults,
} from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import {
  createContractAction,
  prefillAction,
  updateDraftAction,
} from "@/modules/contracts/actions";
import type { ContractTotals } from "@/modules/contracts/queries";
import {
  CONTRACT_FILTERS,
  fieldDef,
  renderContract,
  unresolvedFields,
  validateMergeValues,
  type ContractFilter,
} from "@/modules/contracts/service";
import {
  CONTRACT_STATUS_LABEL,
  type AccountOption,
  type ContractDetail,
  type ContractRow,
  type MergeValues,
  type TemplateOption,
} from "@/modules/contracts/types";

import { ContractText } from "./contract-parts";
import { ContractView } from "./contract-view";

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

export type ContractState = ContractDetail | null | "error";
export type NewStart = {
  accountId: string;
  opportunity: { id: string; name: string } | null;
  values: MergeValues | null;
  templateId: string;
};

/** The contract repository with its detail modal and the new-contract flow (E7-02). */
export function ContractsList({
  q,
  filter,
  sort,
  result,
  openId,
  contract,
  canSend,
  canCreateDeals,
  templates,
  accounts,
  start,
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
  openId: string | null;
  contract: ContractState;
  canSend: boolean;
  canCreateDeals: boolean;
  templates: TemplateOption[];
  accounts: AccountOption[];
  start: NewStart | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const fmt = useFormat();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [search, setSearch] = useState(q);
  const [open, setOpenState] = useState(openId);
  useEffect(() => setOpenState(openId), [openId]);

  const [editing, setEditing] = useState<string | null>(null);
  function url(next: {
    q?: string;
    open?: string | null;
    filter?: ContractFilter;
    sort?: TableSort;
  }) {
    const p = new URLSearchParams();
    const query = next.q ?? search;
    if (query) p.set("q", query);
    const f = next.filter ?? filter;
    if (f !== "all") p.set("status", f);
    const so = next.sort ?? sort;
    if (so.key !== "updated") p.set("sort", `${so.key}.${so.dir}`);
    const o = next.open === undefined ? open : next.open;
    if (o) p.set("open", o);
    const qs = p.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  function setOpen(id: string | null) {
    setEditing(null);
    setOpenState(id);
    startDrawer(() => router.replace(url({ open: id }), { scroll: false }));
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

  const isNew = open === "new";
  const loadingDrawer = drawerPending && open !== openId;
  const current = !isNew && contract && contract !== "error" && !loadingDrawer ? contract : null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {result.total === 0 ? (
          <EmptyState
            title="No contracts yet"
            text="Create the first one from a template: pick the account, fill the form and check the preview."
            actions={
              canSend && (
                <AppButton variant="hero" icon={Plus} onClick={() => setOpen("new")}>
                  New from template
                </AppButton>
              )
            }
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
                  className={cn(
                    "flex min-w-0 flex-col gap-1 rounded-[18px] p-3 md:flex-row md:items-center md:gap-3 md:p-4",
                    k.highlight ? "bg-signal text-signal-fg" : "bg-soft",
                  )}
                >
                  <k.icon className="hidden size-5 shrink-0 md:block" aria-hidden />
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
                    <p className="text-[11px] leading-tight opacity-75 md:text-xs">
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
              {canSend && (
                <AppButton variant="hero" icon={Plus} onClick={() => setOpen("new")}>
                  New from template
                </AppButton>
              )}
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
                  openId={open}
                  onRowClick={(r) => setOpen(r.id)}
                  sort={sort}
                  onSortChange={onSort}
                />
              )}
            </LoadingVeil>
          </div>
        )}
      </section>

      <DockedDrawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={
          isNew
            ? "New contract"
            : editing && current
              ? `Edit ${current.title}`
              : (current?.title ?? "Contract")
        }
        subtitle={
          isNew
            ? start?.opportunity
              ? `From the deal ${start.opportunity.name}`
              : "From a template"
            : current
              ? `${current.accountName} · ${current.templateName}`
              : undefined
        }
      >
        {isNew ? (
          <NewContract
            key={`${start?.accountId ?? ""}-${start?.opportunity?.id ?? ""}`}
            templates={templates}
            accounts={accounts}
            start={start}
            onCancel={() => setOpen(null)}
            onSaved={(id) => setOpen(id)}
          />
        ) : loadingDrawer ? (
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
        ) : editing === current.id ? (
          <NewContract
            key={`edit-${current.id}`}
            templates={[
              {
                id: current.templateId,
                name: current.templateName,
                body: current.body,
                fields: current.fields,
              },
            ]}
            accounts={[{ id: current.accountId, name: current.accountName }]}
            start={null}
            editing={current}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              router.refresh();
            }}
          />
        ) : (
          <ContractView
            key={current.id}
            contract={current}
            canSend={canSend}
            canCreateDeals={canCreateDeals}
            onEdit={() => setEditing(current.id)}
            onOpen={setOpen}
          />
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

// ---------- New from template (E7-02, E7-07) ----------

/** A copy of the errors without one field's message. */
function without(errors: Record<string, string>, key: string) {
  const next = { ...errors };
  delete next[key];
  return next;
}

const selectClass =
  "bg-soft focus:border-ink focus:bg-card h-[50px] w-full rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none disabled:opacity-60";

function NewContract({
  templates,
  accounts,
  start,
  editing,
  onCancel,
  onSaved,
}: {
  templates: TemplateOption[];
  accounts: AccountOption[];
  start: NewStart | null;
  /** Editing a draft: starts at the details, saves over it. */
  editing?: ContractDetail;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(
    editing || (start?.accountId && start.values) ? 2 : 1,
  );
  const [title, setTitle] = useState(editing?.title ?? "");
  const [templateId, setTemplateId] = useState(
    editing?.templateId ??
      templates.find((t) => t.id === start?.templateId)?.id ??
      templates.find((t) => t.name === "Master Services Agreement")?.id ??
      templates[0]?.id ??
      "",
  );
  const [accountId, setAccountId] = useState(editing?.accountId ?? start?.accountId ?? "");
  const [values, setValues] = useState<MergeValues>(editing?.values ?? start?.values ?? {});
  const [prefilledFor, setPrefilledFor] = useState(
    editing ? editing.accountId : start?.values ? start.accountId : "",
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, startBusy] = useTransition();
  const fmt = useFormat();
  const template = templates.find((t) => t.id === templateId);
  const preview = useMemo(
    () =>
      template ? renderContract(template.body, values, fmt.currency) : { text: "", missing: [] },
    [template, values, fmt.currency],
  );
  const unresolved = unresolvedFields(preview.text).length > 0;

  if (!templates.length) {
    return (
      <EmptyState
        title="No templates yet"
        text="An admin can add one in Settings, under Contracts."
        actions={null}
      />
    );
  }

  function next() {
    const e: Record<string, string> = {};
    if (!templateId) e.templateId = "Pick a template.";
    if (!accountId) e.accountId = "Pick an account.";
    setErrors(e);
    if (Object.keys(e).length) return;
    if (prefilledFor === accountId) return setStep(2);
    startBusy(async () => {
      const res = await prefillAction(accountId, start?.opportunity?.id ?? null);
      if (!res.ok) return void notify.error(res.error.message);
      setValues(res.data);
      setPrefilledFor(accountId);
      setStep(2);
    });
  }

  function toPreview() {
    if (!template) return;
    const e = validateMergeValues(template.fields, values, fmt.currency);
    setErrors(e);
    if (Object.keys(e).length) {
      notify.error("Fix the highlighted fields", { id: "contract-form" });
      document.querySelector<HTMLElement>(`[name="${Object.keys(e)[0]}"]`)?.focus();
      return;
    }
    notify.dismiss("contract-form");
    setStep(3);
  }

  function save() {
    if (!template) return;
    startBusy(async () => {
      const picked = Object.fromEntries(template.fields.map((f) => [f, values[f] ?? ""]));
      if (editing) {
        const res = await updateDraftAction(editing.id, { title, values: picked });
        if (res.ok) {
          notify.success(editing.hasPdf ? "Draft saved. Generate the PDF again." : "Draft saved");
          onSaved(res.data);
          return;
        }
        setErrors(res.error.fields ?? {});
        notify.error(res.error.message);
        if (res.error.fields) setStep(2);
        return;
      }
      const res = await createContractAction({
        templateId,
        accountId,
        opportunityId: start?.opportunity?.id ?? "",
        values: picked,
      });
      if (res.ok) {
        notify.success("Draft contract saved");
        onSaved(res.data);
        return;
      }
      setErrors(res.error.fields ?? {});
      notify.error(res.error.message);
      if (res.error.fields) setStep(2);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <ol
        className="text-mute flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold"
        aria-label="Steps"
      >
        {["Template and account", "Details", "Preview"].map((s, i) => (
          <li
            key={s}
            aria-current={step === i + 1 ? "step" : undefined}
            className={cn(step === i + 1 && "text-ink")}
          >
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <>
          <div role="radiogroup" aria-label="Template" className="flex flex-col gap-1.5">
            <span className={cn("text-[13px] font-semibold", errors.templateId && "text-danger")}>
              Template
            </span>
            <div className="flex flex-wrap gap-1.5">
              {templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={templateId === t.id}
                  onClick={() => setTemplateId(t.id)}
                  className={cn(
                    "h-9 rounded-full px-3.5 text-sm font-semibold transition-colors",
                    templateId === t.id ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className={cn("text-[13px] font-semibold", errors.accountId && "text-danger")}>
              Account
            </span>
            <select
              name="accountId"
              value={accountId}
              disabled={!!start?.opportunity}
              onChange={(e) => {
                setAccountId(e.target.value);
                setErrors((cur) => without(cur, "accountId"));
              }}
              className={cn(selectClass, errors.accountId && "border-danger")}
            >
              <option value="">Pick an account</option>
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
          <div className="mt-2 flex justify-between gap-2.5">
            <AppButton type="button" variant="secondary" size="sm" onClick={onCancel}>
              Cancel
            </AppButton>
            <AppButton type="button" size="sm" loading={busy} onClick={next}>
              Next: details
            </AppButton>
          </div>
        </>
      )}

      {step === 2 && template && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            toPreview();
          }}
          className="flex flex-col gap-1"
        >
          <p className="text-mute text-[13px]">
            {template.name} for {accounts.find((a) => a.id === accountId)?.name ?? "the account"}.
            {editing
              ? " Change what you need; the PDF is made again from the new text."
              : ` Filled from the account${start?.opportunity ? " and the won deal" : ""}; check every field.`}
          </p>
          {editing && (
            <PillField
              name="title"
              label="Contract title"
              value={title}
              maxLength={160}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
          <div className="grid gap-x-3 md:grid-cols-2">
            {template.fields.map((f) => {
              const def = fieldDef(f);
              return (
                <PillField
                  key={f}
                  name={f}
                  label={def.label}
                  type={def.kind === "date" ? "date" : "text"}
                  inputMode={def.kind === "money" || def.kind === "number" ? "decimal" : undefined}
                  value={values[f] ?? ""}
                  help={def.hint}
                  error={errors[f]}
                  onChange={(e) => {
                    const v = e.target.value;
                    setValues((cur) => ({ ...cur, [f]: v }));
                    if (errors[f]) setErrors((cur) => without(cur, f));
                  }}
                />
              );
            })}
          </div>
          <div className="mt-4 flex justify-between gap-2.5">
            <AppButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => (editing ? onCancel() : setStep(1))}
            >
              {editing ? "Cancel" : "Back"}
            </AppButton>
            <AppButton type="submit" size="sm">
              Preview
            </AppButton>
          </div>
        </form>
      )}

      {step === 3 && template && (
        <>
          {unresolved && (
            <p role="alert" className="text-danger text-sm">
              Some fields are still empty. Go back and fill them.
            </p>
          )}
          <div className="bg-soft max-h-[50dvh] overflow-y-auto rounded-[20px] p-5">
            <ContractText text={preview.text} />
          </div>
          <div className="flex justify-between gap-2.5">
            <AppButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setStep(2)}
              disabled={busy}
            >
              Back
            </AppButton>
            <AppButton type="button" size="sm" loading={busy} disabled={unresolved} onClick={save}>
              {busy ? "Saving…" : editing ? "Save changes" : "Save draft"}
            </AppButton>
          </div>
        </>
      )}
    </div>
  );
}
