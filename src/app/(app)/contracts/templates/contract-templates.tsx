"use client";

import { useState, useTransition } from "react";
import { Archive, ArchiveRestore, Eye, Mail, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { archiveTemplateAction, saveEmailTemplatesAction } from "@/modules/contracts/actions";
import {
  CONTRACT_EMAIL_INFO,
  CONTRACT_EMAIL_KINDS,
  contractEmailHtml,
  contractEmailVariables,
  fillTokens,
  type ContractEmailKind,
  type ContractEmailTemplates,
} from "@/modules/contracts/emails";
import type { TemplateRow } from "@/modules/contracts/types";

import { useWord } from "@/components/industry/industry-provider";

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
}: {
  templates: TemplateRow[] | "error";
  emails: ContractEmailTemplates | "error";
}) {
  const router = useRouter();
  if (templates === "error" || emails === "error") {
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
      <EmailTemplates saved={emails} />
    </div>
  );
}

// ---------- Templates ----------

const NEW_LINK =
  "bg-signal text-signal-fg group inline-flex h-11 shrink-0 items-center gap-2 rounded-full pr-5 pl-1.5 text-sm font-semibold whitespace-nowrap hover:opacity-90";

/** The template gallery (design T1): each template as a card showing its page. */
function Templates({ templates }: { templates: TemplateRow[] }) {
  const router = useRouter();
  const w = useWord();
  const one = w("contract", { lower: true });
  const many = w("contract", { plural: true, lower: true });
  const [busy, start] = useTransition();

  function archive(t: TemplateRow) {
    start(async () => {
      const res = await archiveTemplateAction(t.id, !t.archived);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(t.archived ? `${t.name} is back in use` : `${t.name} archived`);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="contract-templates" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 id="contract-templates" className="text-lg font-semibold">
            {w("contract")} templates
          </h2>
          <p className="text-mute text-[13px]">
            New {many} start from these. Editing one makes a new version; {many} already made keep
            the text they were made with.
          </p>
        </div>
        <Link href="/contracts/templates/new" className={NEW_LINK}>
          <span className="bg-signal-fg text-signal grid size-[34px] place-items-center rounded-full transition-transform duration-200 group-hover:rotate-[-8deg]">
            <Plus className="size-4" aria-hidden />
          </span>
          New template
        </Link>
      </div>

      {templates.length === 0 ? (
        <div className="bg-card rounded-card p-4 md:p-[26px]">
          <EmptyState
            title="No templates yet"
            text={`Add the first one: write the text and drop in the fields each ${one} fills.`}
            actions={null}
          />
        </div>
      ) : (
        <ul
          className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-[18px]"
          aria-label="Templates"
        >
          {templates.map((t) => (
            <li
              key={t.id}
              data-template={t.name}
              className={cn(
                "bg-card flex flex-col gap-3 rounded-[24px] p-3.5",
                t.archived && "opacity-60",
              )}
            >
              <Link
                href={`/contracts/templates/${t.id}`}
                aria-label={`Edit ${t.name}`}
                className="bg-soft group block h-[150px] overflow-hidden rounded-[18px] px-[22px] pt-[18px]"
              >
                <span
                  aria-hidden
                  className="bg-card flex h-full flex-col gap-[7px] rounded-t-md px-4 pt-[18px] shadow-[0_8px_24px_rgb(20_20_18/0.1)] transition-transform duration-200 group-hover:-translate-y-1"
                >
                  <i className="bg-ink block h-[5px] w-[46%] rounded-full" />
                  {[100, 92, 100, 64, 100, 88, 100].map((width, i) => (
                    <i
                      key={i}
                      className="bg-line block h-[3px] rounded-full"
                      style={{ width: `${width}%` }}
                    />
                  ))}
                </span>
              </Link>
              <div className="px-1.5">
                <b className="flex items-center gap-2 text-[15px] font-semibold">
                  <span className="min-w-0 truncate">{t.name}</span>
                  {t.archived && <Pill>Archived</Pill>}
                </b>
                <small className="text-mute text-xs">
                  Version {t.version} · {t.fields.length} fields · used by {t.contracts}{" "}
                  {t.contracts === 1 ? one : many}
                </small>
              </div>
              <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
                <Link
                  href={`/contracts/templates/${t.id}`}
                  className="bg-soft hover:bg-line inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold"
                >
                  <Pencil className="size-4" aria-hidden /> Edit
                </Link>
                <AppButton
                  variant="ghost"
                  size="sm"
                  icon={t.archived ? ArchiveRestore : Archive}
                  disabled={busy}
                  onClick={() => archive(t)}
                >
                  {t.archived ? "Restore" : "Archive"}
                </AppButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- BalloAds emails ----------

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
