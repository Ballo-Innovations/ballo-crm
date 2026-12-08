"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Archive, ArchiveRestore, Eye, FileText, Mail, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import {
  archiveTemplateAction,
  saveEmailTemplatesAction,
  setApprovalRuleAction,
  saveTemplateAction,
} from "@/modules/contracts/actions";
import {
  CONTRACT_EMAIL_INFO,
  CONTRACT_EMAIL_KINDS,
  contractEmailHtml,
  contractEmailVariables,
  fillTokens,
  type ContractEmailKind,
  type ContractEmailTemplates,
} from "@/modules/contracts/emails";
import { extractMergeFields, fieldDef, renderContract } from "@/modules/contracts/service";
import {
  MERGE_FIELD_DEFS,
  REQUIRED_TEMPLATE_FIELDS,
  type TemplateRow,
} from "@/modules/contracts/types";

import { useWord } from "@/components/industry/industry-provider";

import { ContractText } from "../contract-parts";

/** Sample values for the template preview. */
const SAMPLE: Record<string, string> = {
  accountName: "Kafue Logistics",
  accountCity: "Lusaka",
  sector: "Logistics",
  services: "Dedicated Internet, Colocation",
  annualValue: "480000",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  termMonths: "12",
  paymentTerms: "30 days from invoice",
  uptime: "99.9%",
  responseHours: "4",
  customerSignatory: "Mutale Banda",
  customerTitle: "Chief Operating Officer",
};

const SAMPLE_EMAIL: Record<string, string> = {
  recipientName: "Mutale Banda",
  orgName: "Your company",
  contractTitle: "Kafue Logistics - Master Services Agreement",
  accountName: "Kafue Logistics",
  actionUrl: "#",
  expiresOn: "2 Jan 2027",
  endsOn: "31 Dec 2027",
  daysLeft: "60",
  reason: "Terms changed after the call",
};

/** Contracts, Templates (ADMIN): the contract templates and the BalloAds emails. */
export function ContractsTab({
  templates,
  emails,
  approvalOver,
}: {
  templates: TemplateRow[] | "error";
  emails: ContractEmailTemplates | "error";
  approvalOver: number | null | "error";
}) {
  const router = useRouter();
  if (templates === "error" || emails === "error" || approvalOver === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the templates"
          text="The server didn't respond. Nothing was changed: try again in a moment."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Templates templates={templates} />
      <ApprovalRule saved={approvalOver} />
      <EmailTemplates saved={emails} />
    </div>
  );
}

// ---------- Templates ----------

function Templates({ templates }: { templates: TemplateRow[] }) {
  const router = useRouter();
  const w = useWord();
  const one = w("contract", { lower: true });
  const many = w("contract", { plural: true, lower: true });
  const fmt = useFormat();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [busy, start] = useTransition();
  const current = templates.find((t) => t.id === editing);

  function archive(t: TemplateRow) {
    start(async () => {
      const res = await archiveTemplateAction(t.id, !t.archived);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(t.archived ? `${t.name} is back in use` : `${t.name} archived`);
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="contract-templates"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="contract-templates" className="text-lg font-semibold">
            {w("contract")} templates
          </h2>
          <p className="text-mute text-[13px]">
            New {many} start from these. Editing one makes a new version; {many} already made keep
            the text they were made with.
          </p>
        </div>
        {editing === null && (
          <AppButton variant="hero" icon={Plus} onClick={() => setEditing("new")}>
            New template
          </AppButton>
        )}
      </div>

      {editing !== null ? (
        <TemplateEditor
          key={editing}
          template={current ?? null}
          onDone={() => {
            setEditing(null);
            router.refresh();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : templates.length === 0 ? (
        <EmptyState
          title="No templates yet"
          text={`Add the first one: write the text and drop in the fields each ${one} fills.`}
          actions={null}
        />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Templates">
          {templates.map((t) => (
            <li
              key={t.id}
              className={cn(
                "bg-soft flex flex-wrap items-center gap-3 rounded-[18px] px-4 py-3",
                t.archived && "opacity-70",
              )}
            >
              <FileText className="text-mute size-5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{t.name}</span>
                <span className="text-mute block text-xs">
                  Version {t.version} · {t.fields.length} fields · used by {t.contracts}{" "}
                  {t.contracts === 1 ? one : many} · changed {fmt.date(t.updatedAt)}
                </span>
              </span>
              {t.archived && <Pill>Archived</Pill>}
              <AppButton
                variant="tertiary"
                size="sm"
                icon={Pencil}
                onClick={() => setEditing(t.id)}
              >
                Edit
              </AppButton>
              <AppButton
                variant="ghost"
                size="sm"
                icon={t.archived ? ArchiveRestore : Archive}
                disabled={busy}
                onClick={() => archive(t)}
              >
                {t.archived ? "Restore" : "Archive"}
              </AppButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const FIELD_NAMES = Object.keys(MERGE_FIELD_DEFS);

function TemplateEditor({
  template,
  onDone,
  onCancel,
}: {
  template: TemplateRow | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(template?.name ?? "");
  const [body, setBody] = useState(
    template?.body ??
      "# Service Agreement\n\nBetween {{accountName}} and us, for {{services}}.\n\n## Term\n\nFrom {{startDate}} to {{endDate}}.\n\n## Fees\n\n{{annualValue}} a year, payable {{paymentTerms}}.\n",
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [busy, start] = useTransition();
  const area = useRef<HTMLTextAreaElement>(null);
  const fields = useMemo(() => extractMergeFields(body), [body]);
  const missing = REQUIRED_TEMPLATE_FIELDS.filter((f) => !fields.includes(f));
  const rendered = useMemo(() => renderContract(body, SAMPLE).text, [body]);

  function insert(field: string) {
    const el = area.current;
    const token = `{{${field}}}`;
    if (!el) return setBody((b) => b + token);
    const { selectionStart: a, selectionEnd: b } = el;
    const next = body.slice(0, a) + token + body.slice(b);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await saveTemplateAction(template?.id ?? null, { name, body });
      if (res.ok) {
        notify.success(template ? "Template saved" : "Template added");
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      notify.error(res.error.message);
    });
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-3" aria-label="Template">
      <PillField
        label="Template name"
        value={name}
        maxLength={80}
        error={errors.name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Insert a field">
        <span className="text-mute mr-1 text-xs font-semibold">Insert a field:</span>
        {FIELD_NAMES.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => insert(f)}
            className={cn(
              "h-7 rounded-full px-2.5 text-xs font-semibold transition-colors",
              fields.includes(f) ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {fieldDef(f).label}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5" role="tablist" aria-label="View">
        {[
          { v: false, label: "Write", icon: Pencil },
          { v: true, label: "Preview", icon: Eye },
        ].map((t) => (
          <button
            key={t.label}
            type="button"
            role="tab"
            aria-selected={preview === t.v}
            onClick={() => setPreview(t.v)}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold",
              preview === t.v ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            <t.icon className="size-3.5" aria-hidden /> {t.label}
          </button>
        ))}
      </div>
      {preview ? (
        <div
          className="bg-soft max-h-[55dvh] overflow-y-auto rounded-[20px] p-5"
          aria-label="Preview with sample values"
        >
          <ContractText text={rendered} />
        </div>
      ) : (
        <label className="flex flex-col gap-1.5">
          <span className="sr-only">Template text</span>
          <textarea
            ref={area}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (errors.body) setErrors((cur) => ({ ...cur, body: "" }));
            }}
            rows={16}
            spellCheck
            aria-invalid={!!errors.body}
            className={cn(
              "bg-soft focus:border-ink focus:bg-card min-h-[300px] w-full rounded-[20px] border-[1.5px] border-transparent p-4 font-mono text-[13px] leading-relaxed outline-none",
              errors.body && "border-danger",
            )}
          />
        </label>
      )}
      <p className={cn("text-xs", missing.length || errors.body ? "text-danger" : "text-mute")}>
        {errors.body ??
          (missing.length
            ? `Add ${missing.map((f) => fieldDef(f).label.toLowerCase()).join(", ")}: they set each contract's value and dates.`
            : "Markdown: # and ## for headings, - for bullets, --- for a rule. Fields are filled from the account when a contract is made.")}
      </p>
      <div className="flex flex-wrap justify-between gap-2">
        <AppButton type="button" variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" size="sm" loading={busy} disabled={missing.length > 0}>
          {busy ? "Saving…" : template ? "Save as new version" : "Add template"}
        </AppButton>
      </div>
    </form>
  );
}

// ---------- BalloAds emails ----------

// ---------- Approval before sending ----------

function ApprovalRule({ saved }: { saved: number | null }) {
  const router = useRouter();
  const fmt = useFormat();
  const savedMajor = saved === null ? "" : String(fmt.major(saved));
  const [mode, setMode] = useState<"off" | "all" | "over">(
    saved === null ? "off" : saved === 0 ? "all" : "over",
  );
  const [amount, setAmount] = useState(saved && saved > 0 ? savedMajor : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    let over: number | null = null;
    if (mode === "all") over = 0;
    if (mode === "over") {
      const n = Number(amount.replace(/[,\s]/g, ""));
      if (!amount.trim() || !Number.isFinite(n) || n <= 0) {
        return setError("Enter an annual value above 0.");
      }
      over = n;
    }
    setError(null);
    start(async () => {
      const res = await setApprovalRuleAction({ over });
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Approval rule saved");
      router.refresh();
    });
  }

  const options = [
    { v: "off", label: "No approval", help: "Anyone who can send contracts sends them." },
    { v: "all", label: "Every contract", help: "A manager or admin approves each one first." },
    { v: "over", label: "From an annual value", help: "Only contracts at or above it." },
  ] as const;

  return (
    <section
      aria-labelledby="contract-approval"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="contract-approval" className="text-lg font-semibold">
          Approval before sending
        </h2>
        <p className="text-mute text-[13px]">
          A draft that needs approval can only be sent once another manager or admin approves it.
          Changing the draft afterwards needs a new approval.
        </p>
      </div>
      <form onSubmit={save} noValidate className="flex flex-col gap-2">
        <div
          role="radiogroup"
          aria-label="When contracts need approval"
          className="grid gap-2 sm:grid-cols-3"
        >
          {options.map((o) => (
            <label
              key={o.v}
              className={cn(
                "flex cursor-pointer flex-col gap-0.5 rounded-[18px] border-[1.5px] px-4 py-3",
                mode === o.v ? "border-ink" : "border-line",
              )}
            >
              <span className="flex items-center gap-2 font-semibold">
                <input
                  type="radio"
                  name="approval-mode"
                  value={o.v}
                  checked={mode === o.v}
                  onChange={() => setMode(o.v)}
                  className="accent-ink"
                />
                {o.label}
              </span>
              <span className="text-mute text-xs">{o.help}</span>
            </label>
          ))}
        </div>
        {mode === "over" && (
          <PillField
            className="w-full sm:w-[260px]"
            label={`Annual value from (${fmt.currency})`}
            inputMode="decimal"
            value={amount}
            error={error ?? undefined}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
        <div className="flex justify-end">
          <AppButton type="submit" size="sm" loading={busy}>
            Save
          </AppButton>
        </div>
      </form>
    </section>
  );
}

function EmailTemplates({ saved }: { saved: ContractEmailTemplates }) {
  const router = useRouter();
  const w = useWord();
  const [ids, setIds] = useState<Record<string, string>>(() =>
    Object.fromEntries(CONTRACT_EMAIL_KINDS.map((k) => [k, saved[k] ?? ""])),
  );
  const [previewing, setPreviewing] = useState<ContractEmailKind | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const dirty = CONTRACT_EMAIL_KINDS.some((k) => (saved[k] ?? "") !== ids[k]!.trim());

  function save(e: React.FormEvent) {
    e.preventDefault();
    const bad = Object.fromEntries(
      Object.entries(ids)
        .filter(([, v]) => v.trim() && !/^\d{1,10}$/.test(v.trim()))
        .map(([k]) => [k, "Use the template's number from BalloAds."]),
    );
    setErrors(bad);
    if (Object.keys(bad).length) return;
    start(async () => {
      const res = await saveEmailTemplatesAction(ids);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Email templates saved");
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="contract-emails"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="contract-emails" className="text-lg font-semibold">
          {w("contract")} emails
        </h2>
        <p className="text-mute text-[13px]">
          Sent through BalloAds with our design. The first send saves each design in BalloAds as an
          email template (named &ldquo;BalloCRM - &hellip;&rdquo;), where you can restyle it. To use
          your own, put its BalloAds template number here; it gets the same{" "}
          <code className="text-xs">@fields</code>.
        </p>
      </div>
      <form onSubmit={save} noValidate className="flex flex-col gap-2">
        {CONTRACT_EMAIL_KINDS.map((k) => {
          const info = CONTRACT_EMAIL_INFO[k];
          return (
            <div key={k} className="bg-soft flex flex-col gap-2 rounded-[18px] px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <Mail className="text-mute size-5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{info.label}</span>
                  <span className="text-mute block text-xs">
                    To {info.to.charAt(0).toLowerCase() + info.to.slice(1)} · fields:{" "}
                    {info.variables.map((v) => `@${v}`).join(", ")}
                  </span>
                </span>
                <AppButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon={Eye}
                  aria-expanded={previewing === k}
                  onClick={() => setPreviewing((p) => (p === k ? null : k))}
                >
                  {previewing === k ? "Hide" : "Preview"}
                </AppButton>
                <PillField
                  className="w-full sm:w-[200px]"
                  label="BalloAds template no."
                  inputMode="numeric"
                  value={ids[k]}
                  error={errors[k]}
                  help={ids[k]!.trim() ? undefined : "Blank: our design"}
                  onChange={(e) => setIds((cur) => ({ ...cur, [k]: e.target.value }))}
                />
              </div>
              {previewing === k && (
                <iframe
                  title={`${info.label} preview`}
                  sandbox=""
                  className="h-[520px] w-full rounded-[14px] border-0 bg-white"
                  srcDoc={fillTokens(contractEmailHtml(k), contractEmailVariables(k, SAMPLE_EMAIL))}
                />
              )}
            </div>
          );
        })}
        <div className="flex justify-end pt-1">
          <AppButton type="submit" size="sm" loading={busy} disabled={!dirty}>
            {busy ? "Saving…" : "Save email templates"}
          </AppButton>
        </div>
      </form>
    </section>
  );
}
