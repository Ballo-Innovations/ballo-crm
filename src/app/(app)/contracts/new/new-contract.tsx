"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { createContractAction, prefillAction } from "@/modules/contracts/actions";
import { displayValues, validateMergeValues } from "@/modules/contracts/service";
import type { AccountOption, MergeValues, TemplateOption } from "@/modules/contracts/types";

import { FillSheet, Sheet, focusNextBlank } from "../contract-sheet";

export type NewStart = {
  accountId: string;
  opportunity: { id: string; name: string } | null;
  values: MergeValues | null;
  templateId: string;
};

const LINK_PRIMARY =
  "bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold";

/** New contract (design N8): pick the account and template, then fill the contract itself. */
export function NewContract({
  templates,
  accounts,
  start,
  canManageTemplates,
}: {
  templates: TemplateOption[];
  accounts: AccountOption[];
  start: NewStart;
  canManageTemplates: boolean;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const [step, setStep] = useState<1 | 2>(1);
  const [accountId, setAccountId] = useState(start.accountId);
  const [templateId, setTemplateId] = useState(
    templates.find((t) => t.id === start.templateId)?.id ??
      (templates.length === 1 ? templates[0]!.id : ""),
  );
  const [values, setValues] = useState<MergeValues>(start.values ?? {});
  const [prefilledFor, setPrefilledFor] = useState(start.values ? start.accountId : "");
  const [pickErrors, setPickErrors] = useState<{ accountId?: string; templateId?: string }>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  // Plain state, not a transition: the step change inside one left the button pending for good.
  const [busy, setBusy] = useState<"prefill" | "save" | null>(null);
  const run = (kind: "prefill" | "save", work: () => Promise<void>) => {
    setBusy(kind);
    work()
      .catch(() => notify.error("That did not go through. Try again."))
      .finally(() => setBusy(null));
  };
  const sheet = useRef<HTMLDivElement>(null);

  const template = templates.find((t) => t.id === templateId);
  const account = accounts.find((a) => a.id === accountId);
  const fields = useMemo(() => template?.fields ?? [], [template]);
  const errors = useMemo(
    () => ({ ...serverErrors, ...validateMergeValues(fields, values, fmt.currency) }),
    [serverErrors, fields, values, fmt.currency],
  );
  const display = useMemo(() => displayValues(values, fmt.currency), [values, fmt.currency]);
  const empty = fields.filter((f) => !(values[f] ?? "").trim());
  const filled = fields.length - empty.length;
  const wrong = Object.keys(errors).filter((f) => !empty.includes(f));

  // Typed values are lost on a reload or a closed tab: ask first.
  useEffect(() => {
    if (!touched) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [touched]);

  if (!templates.length) {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <EmptyState
          title="No templates yet"
          text={
            canManageTemplates
              ? "Contracts are made from templates. Add the first one, then come back."
              : "Contracts are made from templates. Ask an admin to add one."
          }
          actions={
            canManageTemplates ? (
              <Link href="/contracts/templates/new" className={LINK_PRIMARY}>
                New template
              </Link>
            ) : (
              <Link href="/contracts" className={LINK_PRIMARY}>
                Back to contracts
              </Link>
            )
          }
        />
      </section>
    );
  }

  function toDocument() {
    const e: typeof pickErrors = {};
    if (!accountId) e.accountId = "Pick an account.";
    if (!templateId) e.templateId = "Pick a template.";
    setPickErrors(e);
    if (Object.keys(e).length) return;
    const open = () => {
      setStep(2);
      document.getElementById("main")?.scrollTo({ top: 0 });
    };
    if (prefilledFor === accountId) return open();
    run("prefill", async () => {
      const res = await prefillAction(accountId, start.opportunity?.id ?? null);
      if (!res.ok) return void notify.error(res.error.message);
      setValues(res.data);
      setPrefilledFor(accountId);
      open();
    });
  }

  function save() {
    if (!template) return;
    if (empty.length || wrong.length) {
      if (!focusNextBlank(sheet.current)) {
        sheet.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      return;
    }
    run("save", async () => {
      const res = await createContractAction({
        templateId: template.id,
        accountId,
        opportunityId: start.opportunity?.id ?? "",
        values: Object.fromEntries(fields.map((f) => [f, values[f] ?? ""])),
      });
      if (!res.ok) {
        setServerErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      setTouched(false);
      notify.success("Draft contract saved");
      router.push(`/contracts/${res.data}`);
    });
  }

  if (step === 1) {
    return (
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-[22px]">
        <Link
          href="/contracts"
          className="text-mute hover:text-ink inline-flex items-center gap-1.5 self-start text-[13px] font-semibold"
        >
          <ArrowLeft className="size-4" aria-hidden /> Contracts
        </Link>
        <div>
          <p className="text-mute text-xs font-semibold tracking-[0.07em] uppercase">
            New contract · step 1 of 2
          </p>
          <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-[-0.015em] md:text-[34px]">
            Who is it for, and which contract?
          </h1>
          <p className="text-mute mt-2 text-sm">
            {start.opportunity
              ? `From the deal ${start.opportunity.name}: its products and value carry over.`
              : "The contract is filled from the account. You check and finish it on the next screen."}
          </p>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className={cn("text-[13px] font-semibold", pickErrors.accountId && "text-danger")}>
            Account
          </span>
          <select
            name="accountId"
            value={accountId}
            disabled={!!start.opportunity}
            aria-invalid={pickErrors.accountId ? true : undefined}
            onChange={(e) => {
              setAccountId(e.target.value);
              setPickErrors((cur) => ({ ...cur, accountId: undefined }));
            }}
            className={cn(
              "bg-card focus:border-ink h-[54px] w-full rounded-full border-[1.5px] border-transparent px-5 text-[15px] font-semibold outline-none disabled:opacity-60",
              pickErrors.accountId && "border-danger",
            )}
          >
            <option value="">Pick an account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          {pickErrors.accountId && (
            <span className="text-danger pl-1 text-xs">{pickErrors.accountId}</span>
          )}
        </label>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span
              id="template-label"
              className={cn("text-[13px] font-semibold", pickErrors.templateId && "text-danger")}
            >
              Contract type
            </span>
            {canManageTemplates && (
              <Link
                href="/contracts/templates"
                className="text-mute hover:text-ink text-[13px] font-semibold underline underline-offset-[3px]"
              >
                Manage templates
              </Link>
            )}
          </div>
          <div
            role="radiogroup"
            aria-labelledby="template-label"
            className="grid gap-3 md:grid-cols-2"
          >
            {templates.map((t) => {
              const on = templateId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setTemplateId(t.id);
                    setPickErrors((cur) => ({ ...cur, templateId: undefined }));
                  }}
                  className={cn(
                    "bg-card grid grid-cols-[38px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-1 rounded-[22px] border-[1.5px] p-[18px] text-left transition-[box-shadow,border-color]",
                    on
                      ? "border-ink shadow-[0_0_0_4px_var(--signal)]"
                      : "hover:border-bar2 border-transparent",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "row-span-2 grid h-[46px] w-[38px] place-items-center rounded-[9px]",
                      on ? "bg-ink text-shell" : "bg-soft text-mute",
                    )}
                  >
                    <FileText className="size-[18px]" />
                  </span>
                  <b className="self-end text-[15px] font-semibold">{t.name}</b>
                  <small className="text-mute line-clamp-2 self-start text-[13px]">
                    {t.summary || `${t.fields.length} values to fill`}
                  </small>
                </button>
              );
            })}
          </div>
          {pickErrors.templateId && (
            <span className="text-danger pl-1 text-xs">{pickErrors.templateId}</span>
          )}
        </div>

        <div className="flex flex-wrap justify-between gap-2.5">
          <Link
            href="/contracts"
            className="border-ink hover:bg-soft inline-flex h-11 items-center rounded-full border-[1.5px] px-5 text-sm font-semibold"
          >
            Cancel
          </Link>
          <AppButton
            variant="hero"
            icon={ArrowRight}
            loading={busy === "prefill"}
            onClick={toDocument}
          >
            Continue to the contract
          </AppButton>
        </div>
      </div>
    );
  }

  const ready = !empty.length && !wrong.length;
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="bg-card sticky -top-4 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-b-[24px] py-2.5 pr-2.5 pl-3 shadow-[0_8px_28px_rgb(20_20_18/0.07)] md:-top-[22px]">
        <button
          type="button"
          aria-label="Back to account and contract type"
          onClick={() => setStep(1)}
          className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
        <div className="min-w-0 flex-1 basis-[50%] leading-tight md:basis-[220px]">
          <b className="block text-[15px] font-bold">New contract</b>
          <small className="text-mute block truncate text-xs">
            {template?.name} for {account?.name ?? "the account"} ·{" "}
            <button
              type="button"
              onClick={() => setStep(1)}
              className="text-ink font-semibold underline underline-offset-2"
            >
              Change
            </button>
          </small>
        </div>
        <span className="inline-flex items-center gap-2.5 text-[13px] font-semibold whitespace-nowrap">
          <span data-filled>
            {filled} of {fields.length} filled
          </span>
          <span className="bg-line hidden h-2 w-[120px] overflow-hidden rounded-full md:block">
            <i
              className="bg-ink block h-full rounded-full transition-[width] duration-200"
              style={{ width: `${fields.length ? (filled / fields.length) * 100 : 100}%` }}
            />
          </span>
        </span>
        {empty.length > 0 && (
          <AppButton
            variant="tertiary"
            size="sm"
            icon={ArrowRight}
            onClick={() => focusNextBlank(sheet.current)}
          >
            Next blank
          </AppButton>
        )}
        <Link
          href="/contracts"
          className="border-ink hover:bg-soft hidden h-[34px] items-center rounded-full border-[1.5px] px-3.5 text-[13px] font-semibold md:inline-flex"
        >
          Cancel
        </Link>
        <AppButton
          size="sm"
          loading={busy === "save"}
          disabled={!ready}
          className="ml-auto md:ml-0"
          onClick={save}
        >
          {busy === "save" ? "Saving…" : "Save draft"}
        </AppButton>
      </div>

      <div className="mx-auto w-full max-w-[820px]">
        <p
          data-hint
          role="status"
          className={cn("mb-3 text-center text-[13px]", wrong.length ? "text-danger" : "text-mute")}
        >
          {wrong.length
            ? errors[wrong[0]!]
            : empty.length
              ? `Type straight into the highlighted values. ${empty.length} ${empty.length === 1 ? "blank still needs" : "blanks still need"} a value.`
              : "Everything is filled. Read it through, then save the draft."}
        </p>
        <Sheet ref={sheet} data-contract-text>
          {template && (
            <FillSheet
              body={template.body}
              values={values}
              display={display}
              errors={errors}
              onChange={(name, v) => {
                setTouched(true);
                setValues((cur) => ({ ...cur, [name]: v }));
                if (serverErrors[name]) {
                  setServerErrors((cur) => {
                    const next = { ...cur };
                    delete next[name];
                    return next;
                  });
                }
              }}
            />
          )}
        </Sheet>
      </div>
    </div>
  );
}
