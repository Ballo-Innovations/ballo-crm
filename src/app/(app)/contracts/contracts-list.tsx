"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Copy, Download, FileText, Plus, Search, Send, Trash2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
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
import { formatDate } from "@/lib/dates";
import { formatZMW, formatZMWCompact } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  createContractAction,
  generatePdfAction,
  prefillAction,
  sendContractAction,
} from "@/modules/contracts/actions";
import {
  fieldDef,
  renderContract,
  unresolvedFields,
  validateMergeValues,
} from "@/modules/contracts/service";
import {
  CONTRACT_STATUS_LABEL,
  type AccountOption,
  type ContractDetail,
  type ContractRow,
  type MergeValues,
  type TemplateOption,
} from "@/modules/contracts/types";

import { ContractProgress, ContractText } from "./contract-parts";

const STRONG = new Set(["SIGNED", "ACTIVE"]);

const COLUMNS: Column<ContractRow>[] = [
  {
    key: "title",
    header: "Contract",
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
    cell: (r) => formatZMWCompact(r.annualValue),
  },
  { key: "ends", header: "Ends", numeric: true, cell: (r) => formatDate(r.endDate) },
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
  result,
  openId,
  contract,
  canSend,
  templates,
  accounts,
  start,
}: {
  q: string;
  result: { rows: ContractRow[]; total: number };
  openId: string | null;
  contract: ContractState;
  canSend: boolean;
  templates: TemplateOption[];
  accounts: AccountOption[];
  start: NewStart | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [search, setSearch] = useState(q);
  const [open, setOpenState] = useState(openId);
  useEffect(() => setOpenState(openId), [openId]);

  function url(next: { q?: string; open?: string | null }) {
    const p = new URLSearchParams();
    const query = next.q ?? search;
    if (query) p.set("q", query);
    const o = next.open === undefined ? open : next.open;
    if (o) p.set("open", o);
    const qs = p.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  function setOpen(id: string | null) {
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
                {result.rows.length} of {result.total}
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
                  text={`Nothing matches "${q}". Try a contract title or an account name.`}
                  onClear={() => onSearch("")}
                />
              ) : (
                <DataTable
                  label="Contracts"
                  rows={result.rows}
                  columns={COLUMNS}
                  getRowId={(r) => r.id}
                  openId={open}
                  onRowClick={(r) => setOpen(r.id)}
                />
              )}
            </LoadingVeil>
          </div>
        )}
      </section>

      <DockedDrawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={isNew ? "New contract" : (current?.title ?? "Contract")}
        subtitle={
          isNew
            ? start?.opportunity
              ? `From the won deal ${start.opportunity.name}`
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
        ) : (
          <ContractView key={current.id} contract={current} canSend={canSend} />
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
  onCancel,
  onSaved,
}: {
  templates: TemplateOption[];
  accounts: AccountOption[];
  start: NewStart | null;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(start?.accountId && start.values ? 2 : 1);
  const [templateId, setTemplateId] = useState(
    templates.find((t) => t.id === start?.templateId)?.id ??
      templates.find((t) => t.name === "Master Services Agreement")?.id ??
      templates[0]?.id ??
      "",
  );
  const [accountId, setAccountId] = useState(start?.accountId ?? "");
  const [values, setValues] = useState<MergeValues>(start?.values ?? {});
  const [prefilledFor, setPrefilledFor] = useState(start?.values ? start.accountId : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, startBusy] = useTransition();
  const template = templates.find((t) => t.id === templateId);
  const preview = useMemo(
    () => (template ? renderContract(template.body, values) : { text: "", missing: [] }),
    [template, values],
  );
  const unresolved = unresolvedFields(preview.text).length > 0;

  if (!templates.length) {
    return (
      <EmptyState
        title="No templates yet"
        text="Ask an admin to load the contract templates (run the seed)."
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
    const e = validateMergeValues(template.fields, values);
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
      const res = await createContractAction({
        templateId,
        accountId,
        opportunityId: start?.opportunity?.id ?? "",
        values: Object.fromEntries(template.fields.map((f) => [f, values[f] ?? ""])),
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
      <ol className="text-mute flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold" aria-label="Steps">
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
            Filled from the account{start?.opportunity ? " and the won deal" : ""}; check every
            field.
          </p>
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
            <AppButton type="button" variant="secondary" size="sm" onClick={() => setStep(1)}>
              Back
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
            <AppButton
              type="button"
              size="sm"
              loading={busy}
              disabled={unresolved}
              onClick={save}
            >
              {busy ? "Saving…" : "Save draft"}
            </AppButton>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- Contract detail (E7-03, E7-04) ----------

export function ContractView({
  contract: c,
  canSend,
}: {
  contract: ContractDetail;
  canSend: boolean;
}) {
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [sending, setSending] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const waiting = c.signers.filter((s) => !s.signedAt).length;

  function generate() {
    setStorageError(null);
    startBusy(async () => {
      const res = await generatePdfAction(c.id);
      if (res.ok) {
        notify.success("PDF generated");
        router.refresh();
      } else {
        setStorageError(res.error.message);
        notify.error("The PDF wasn't generated");
      }
    });
  }

  const card =
    c.status === "DRAFT"
      ? c.hasPdf
        ? {
            title: "The PDF is ready",
            context: "Add the signers and send it for signature.",
          }
        : { title: "Generate the PDF", context: "The PDF is what the signers read and sign." }
      : c.status === "SENT" || c.status === "PARTIALLY_SIGNED"
        ? {
            title: `Waiting for ${waiting} ${waiting === 1 ? "signature" : "signatures"}`,
            context: "Each signer has an email with a link that works once.",
          }
        : {
            title: "Signed by everyone",
            context: "The signed PDF carries every signature, time and IP.",
          };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden
          className="bg-soft grid h-14 w-[46px] shrink-0 place-items-center rounded-[10px]"
        >
          <FileText className="text-mute size-5" />
        </span>
        <p className="text-mute min-w-0 flex-1 text-[13px]">
          {c.accountName}
          {c.opportunityName ? ` · from ${c.opportunityName}` : ""}
        </p>
        <span className="text-[22px] font-bold tabular-nums">{formatZMW(c.annualValue)}</span>
      </div>

      <ContractProgress status={c.status} />

      <div className="bg-ink text-shell flex flex-wrap items-center gap-4 rounded-[22px] px-5 py-[18px]">
        <div className="min-w-[200px] flex-1">
          <p className="text-xs font-semibold tracking-[0.07em] uppercase opacity-60">
            {CONTRACT_STATUS_LABEL[c.status]}
          </p>
          <p data-status-title className="my-0.5 text-xl font-semibold">
            {card.title}
          </p>
          <p className="text-[13px] opacity-75">{card.context}</p>
        </div>
        {canSend && c.status === "DRAFT" && !c.hasPdf && (
          <AppButton variant="hero" icon={FileText} loading={busy} onClick={generate}>
            Generate PDF
          </AppButton>
        )}
        {canSend && c.status === "DRAFT" && c.hasPdf && !sending && (
          <AppButton variant="hero" icon={Send} onClick={() => setSending(true)}>
            Send for signature
          </AppButton>
        )}
        {c.hasSignedPdf && (c.status === "SIGNED" || c.status === "ACTIVE") && (
          <a
            href={`/contracts/${c.id}/pdf?signed=1`}
            target="_blank"
            rel="noreferrer"
            className="bg-signal text-signal-fg inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold"
          >
            <Download className="size-4" aria-hidden /> Signed PDF
          </a>
        )}
      </div>

      {storageError && (
        <p
          role="alert"
          className="border-danger text-danger rounded-[18px] border-[1.5px] px-4 py-3 text-sm"
        >
          {storageError} The contract is still a draft.
        </p>
      )}

      {sending && (
        <SendForm
          contractId={c.id}
          onCancel={() => setSending(false)}
          onSent={() => {
            setSending(false);
            router.refresh();
          }}
        />
      )}

      <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {[
          ["Start", formatDate(c.startDate)],
          ["End", formatDate(c.endDate)],
          ["Template", c.templateName],
          ["Status", CONTRACT_STATUS_LABEL[c.status]],
        ].map(([k, v]) => (
          <div key={k} className="bg-soft rounded-[14px] px-3 py-2.5 text-xs">
            <dt className="text-mute">{k}</dt>
            <dd className="mt-0.5 text-sm font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      {c.signers.length > 0 && (
        <section aria-label="Signers" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Signers</h3>
          {c.signers.map((s) => (
            <div
              key={s.id}
              data-signer
              className="bg-soft flex flex-wrap items-center gap-2 rounded-[14px] px-3 py-2.5 text-sm"
            >
              <span className="text-mute w-5 tabular-nums">{s.order}.</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{s.name}</span>
                <span className="text-mute block truncate text-xs">{s.email}</span>
              </span>
              {s.signedAt ? (
                <Pill strong>Signed {formatDate(s.signedAt, { year: false })}</Pill>
              ) : (
                <Pill>Waiting</Pill>
              )}
              {s.link && (
                <AppButton
                  variant="tertiary"
                  size="sm"
                  icon={Copy}
                  data-sign-link={s.link}
                  onClick={() =>
                    navigator.clipboard?.writeText(s.link!).then(
                      () => notify.success("Signing link copied"),
                      () => notify.error("Couldn't copy the link"),
                    )
                  }
                >
                  Copy link
                </AppButton>
              )}
            </div>
          ))}
        </section>
      )}

      {c.hasPdf && (
        <a
          href={`/contracts/${c.id}/pdf`}
          target="_blank"
          rel="noreferrer"
          className="bg-soft hover:bg-line inline-flex h-[34px] items-center gap-1.5 self-start rounded-full px-3.5 text-[13px] font-semibold"
        >
          <Download className="size-3.5" aria-hidden /> Download PDF
        </a>
      )}

      <details>
        <summary className="cursor-pointer text-sm font-semibold">Contract text</summary>
        <div className="bg-soft mt-2 rounded-[20px] p-5">
          <ContractText text={c.text} />
        </div>
      </details>
    </div>
  );
}

function SendForm({
  contractId,
  onCancel,
  onSent,
}: {
  contractId: string;
  onCancel: () => void;
  onSent: () => void;
}) {
  const [signers, setSigners] = useState([{ name: "", email: "" }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, startBusy] = useTransition();
  const edit = (i: number, key: "name" | "email", v: string) =>
    setSigners((cur) => cur.map((x, j) => (j === i ? { ...x, [key]: v } : x)));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startBusy(async () => {
      const res = await sendContractAction(contractId, { signers });
      if (res.ok) {
        notify.success("Sent for signature");
        onSent();
        return;
      }
      setErrors(res.error.fields ?? {});
      notify.error(res.error.message);
    });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="Send for signature"
      className="border-line flex flex-col gap-2 rounded-[22px] border-[1.5px] p-4"
    >
      <h3 className="text-sm font-semibold">Who signs, in order</h3>
      {signers.map((s, i) => (
        <div key={i} className="grid items-start gap-x-2 md:grid-cols-[1fr_1fr_auto]">
          <PillField
            label={`Signer ${i + 1} name`}
            value={s.name}
            error={errors[`signers.${i}.name`]}
            onChange={(e) => edit(i, "name", e.target.value)}
          />
          <PillField
            label={`Signer ${i + 1} email`}
            type="email"
            value={s.email}
            error={errors[`signers.${i}.email`]}
            onChange={(e) => edit(i, "email", e.target.value)}
          />
          {signers.length > 1 && (
            <button
              type="button"
              aria-label={`Remove signer ${i + 1}`}
              onClick={() => setSigners((cur) => cur.filter((_, j) => j !== i))}
              className="bg-soft hover:bg-line mt-[30px] grid size-9 place-items-center rounded-full"
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      ))}
      {(errors.signers || errors._form) && (
        <p className="text-danger text-xs">{errors.signers ?? errors._form}</p>
      )}
      <div className="flex flex-wrap justify-between gap-2 pt-2">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          icon={Plus}
          disabled={signers.length >= 5}
          onClick={() => setSigners((cur) => [...cur, { name: "", email: "" }])}
        >
          Add signer
        </AppButton>
        <div className="flex gap-2">
          <AppButton type="button" variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </AppButton>
          <AppButton type="submit" size="sm" loading={busy}>
            {busy ? "Sending…" : "Send"}
          </AppButton>
        </div>
      </div>
    </form>
  );
}
