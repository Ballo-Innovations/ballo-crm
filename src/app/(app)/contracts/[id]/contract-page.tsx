"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  CopyPlus,
  Download,
  Mail,
  PenLine,
  Plus,
  RefreshCw,
  Repeat,
  Send,
  Sparkles,
  Trash2,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import type { Formatter } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  contractSummaryAction,
  deleteDraftAction,
  duplicateContractAction,
  generatePdfAction,
  renewContractAction,
  resendLinkAction,
  sendContractAction,
  terminateContractAction,
  updateDraftAction,
  voidContractAction,
} from "@/modules/contracts/actions";
import {
  CONTRACT_STEPS,
  canDo,
  displayValues,
  extractMergeFields,
  fieldDef,
  stepIndex,
  termProgress,
  validateMergeValues,
} from "@/modules/contracts/service";
import {
  CONTRACT_STATUS_LABEL,
  REQUIRED_TEMPLATE_FIELDS,
  type ContractDetail,
  type MergeValues,
  type SignerView,
} from "@/modules/contracts/types";

import {
  FillSheet,
  Sheet,
  SheetBlocks,
  SheetEditor,
  TOKEN_VALUE,
  focusNextBlank,
  readInline,
} from "../contract-sheet";

type Dialog = null | "delete" | "void" | "terminate" | "renew";
type Saving = "idle" | "saving" | "saved" | "error";

/** The banner's words for each status. */
function statusWords(
  c: ContractDetail,
  waiting: number,
  fmt: Formatter,
): { title: string; context: string } {
  switch (c.status) {
    case "DRAFT":
      return {
        title: "Draft, not sent yet",
        context: "Check the contract below, then send it for signature.",
      };
    case "SENT":
    case "PARTIALLY_SIGNED":
      return {
        title: `Waiting for ${waiting} ${waiting === 1 ? "signature" : "signatures"}`,
        context:
          "Signers sign in order. Each gets an email when it's their turn, and a reminder every 3 days.",
      };
    case "SIGNED":
      return {
        title: "Signed by everyone",
        context: `It goes live on ${fmt.day(c.startDate)}. The signed PDF carries every signature, time and IP.`,
      };
    case "ACTIVE":
      return {
        title: `Live until ${fmt.day(c.endDate)}`,
        context: "The account owner is emailed 90, 60 and 30 days before it ends.",
      };
    case "EXPIRED":
      return { title: `Ended on ${fmt.day(c.endDate)}`, context: "Renew it to start a new term." };
    case "TERMINATED":
      return {
        title: `Terminated on ${fmt.date(c.terminatedAt ?? c.endDate)}`,
        context: c.terminationReason ?? "",
      };
    case "VOIDED":
      return {
        title: `Cancelled on ${fmt.date(c.voidedAt ?? c.createdAt)}`,
        context: c.voidReason ?? "The signing links stopped working.",
      };
  }
}

const SIGNER_PILL: Record<SignerView["state"], string> = {
  ready: "Their turn",
  waiting: "Waits for earlier signer",
  expired: "Link expired",
  used: "Signed",
  closed: "Closed",
};

const GHOST_ON_INK =
  "border-shell/40 hover:bg-shell/10 inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] px-5 text-sm font-semibold whitespace-nowrap disabled:opacity-50";
const CARD = "bg-card rounded-[24px] p-5";

/** A contract's own page (design C7: banner + document). */
export function ContractPage({
  contract: c,
  canSend,
  canCreateDeals,
  canReword,
}: {
  contract: ContractDetail;
  canSend: boolean;
  canCreateDeals: boolean;
  canReword: boolean;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const [busy, startBusy] = useTransition();
  const [sending, setSending] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState("");
  const [createDeal, setCreateDeal] = useState(canCreateDeals);
  const [allActivity, setAllActivity] = useState(false);
  const [floating, setFloating] = useState(false);
  const banner = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const sendBox = useRef<HTMLDivElement>(null);

  const waiting = c.signers.filter((s) => !s.signedAt).length;
  const signed = c.signers.length - waiting;
  const words = statusWords(c, waiting, fmt);
  const can = (a: Parameters<typeof canDo>[1]) => canSend && canDo(c.status, a);
  const editable = can("edit");

  // ----- Editing a draft in place -----
  const [title, setTitle] = useState(c.title);
  const [values, setValues] = useState<MergeValues>(c.values);
  const [saving, setSaving] = useState<Saving>("idle");
  const [wording, setWording] = useState(false);
  const [draftBody, setDraftBody] = useState(c.body);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pdfFresh = useRef(c.hasPdf);
  const pending = useRef<{ title: string; values: MergeValues } | null>(null);

  const fields = c.fields;
  const errors = useMemo(
    () => (editable ? validateMergeValues(fields, values, fmt.currency) : {}),
    [editable, fields, values, fmt.currency],
  );
  const problems = Object.keys(errors).length;
  const display = useMemo(() => displayValues(values, fmt.currency), [values, fmt.currency]);

  /** Saves what is on the sheet; saves run one after another so the last one wins. */
  function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return queue.current.then(() => true);
    pending.current = null;
    setSaving("saving");
    const run = queue.current.then(async () => {
      const res = await updateDraftAction(c.id, {
        title: next.title.trim() || c.title,
        values: Object.fromEntries(fields.map((f) => [f, next.values[f] ?? ""])),
      });
      if (!res.ok) {
        setSaving("error");
        notify.error(res.error.message, { id: "contract-save" });
        return false;
      }
      pdfFresh.current = false;
      if (!pending.current) {
        setSaving("saved");
        router.refresh();
      }
      return true;
    });
    queue.current = run;
    return run;
  }

  function change(next: { title?: string; values?: MergeValues }) {
    const t = next.title ?? title;
    const v = next.values ?? values;
    if (next.title !== undefined) setTitle(t);
    if (next.values) setValues(v);
    clearTimeout(timer.current);
    // Only a complete, valid contract is saved; until then the sheet says what is missing.
    if (Object.keys(validateMergeValues(fields, v, fmt.currency)).length) {
      pending.current = null;
      setSaving("idle");
      return;
    }
    pending.current = { title: t, values: v };
    timer.current = setTimeout(flush, 900);
  }

  // Leaving with a save still waiting: send it first.
  useEffect(() => {
    const onHide = () => void (pending.current && flush());
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The slim bar appears once the banner has scrolled away.
  useEffect(() => {
    const el = banner.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setFloating(!e!.isIntersecting), {
      root: document.getElementById("main"),
      threshold: 0,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (sending) sendBox.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [sending]);

  // Send on the renewals page opens the draft here with `?send=1`: the send form opens once
  // (after the same checks as the button), and the parameter leaves the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("send") !== "1") return;
    url.searchParams.delete("send");
    window.history.replaceState(null, "", url);
    if (can("send")) startSend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function act<T>(
    work: () => Promise<{ ok: true; data: T } | { ok: false; error: { message: string } }>,
    done: (data: T) => void,
  ) {
    startBusy(async () => {
      const res = await work();
      if (!res.ok) return void notify.error(res.error.message);
      setDialog(null);
      setReason("");
      done(res.data);
    });
  }

  /** A draft's PDF is made from what is on the sheet right now. */
  async function ensurePdf(): Promise<boolean> {
    if (!(await flush())) return false;
    if (pdfFresh.current) return true;
    const res = await generatePdfAction(c.id);
    if (!res.ok) {
      notify.error(`${res.error.message} The contract is still a draft.`);
      return false;
    }
    pdfFresh.current = true;
    return true;
  }

  function blockedByBlanks() {
    if (!problems) return false;
    notify.error(
      problems === 1 ? "One value on the contract needs fixing first" : "Fill the contract first",
      { id: "contract-save" },
    );
    if (!focusNextBlank(sheet.current)) {
      sheet.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    return true;
  }

  function startSend() {
    if (wording) return void notify.info("Save or cancel the wording changes first");
    if (blockedByBlanks()) return;
    setSending(true);
  }

  function downloadDraft() {
    if (wording) return void notify.info("Save or cancel the wording changes first");
    if (blockedByBlanks()) return;
    // Opened now, while the click still counts, and pointed at the PDF once it exists.
    const tab = window.open("", "_blank");
    startBusy(async () => {
      if (await ensurePdf()) {
        const url = `/contracts/${c.id}/pdf`;
        if (tab) tab.location.href = url;
        else window.location.assign(url);
        router.refresh();
      } else tab?.close();
    });
  }

  function saveWording() {
    startBusy(async () => {
      const used = extractMergeFields(draftBody);
      const res = await updateDraftAction(c.id, {
        title: title.trim() || c.title,
        values: Object.fromEntries(used.map((f) => [f, values[f] ?? ""])),
        body: draftBody,
      });
      if (!res.ok) {
        const fieldsWrong = Object.keys(res.error.fields ?? {}).filter((k) => k !== "body");
        return void notify.error(
          fieldsWrong.length
            ? `Save the wording without new fields, or fill them first: ${fieldsWrong.map((f) => fieldDef(f).label.toLowerCase()).join(", ")}.`
            : res.error.message,
        );
      }
      pdfFresh.current = false;
      setWording(false);
      notify.success("Wording saved");
      router.refresh();
    });
  }

  const wordingMissing = REQUIRED_TEMPLATE_FIELDS.filter(
    (f) => !extractMergeFields(draftBody).includes(f),
  );

  const primary =
    can("send") && !sending ? (
      <AppButton variant="hero" icon={Send} onClick={startSend}>
        Send for signature
      </AppButton>
    ) : null;

  const pdfLink = (cls: string) =>
    c.status === "DRAFT" ? (
      canSend && (
        <button type="button" disabled={busy} onClick={downloadDraft} className={cls}>
          <Download className="size-4" aria-hidden /> Download PDF
        </button>
      )
    ) : c.hasPdf ? (
      <a href={`/contracts/${c.id}/pdf`} target="_blank" rel="noreferrer" className={cls}>
        <Download className="size-4" aria-hidden /> Download PDF
      </a>
    ) : null;

  const signedLink = c.hasSignedPdf && c.status !== "VOIDED" && (
    <a
      href={`/contracts/${c.id}/pdf?signed=1`}
      target="_blank"
      rel="noreferrer"
      className="bg-signal text-signal-fg inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold whitespace-nowrap"
    >
      <Download className="size-4" aria-hidden /> Signed PDF
    </a>
  );

  const progress = termProgress(
    { startDate: new Date(c.startDate), endDate: new Date(c.endDate) },
    new Date(),
  );
  const events = allActivity ? c.events : c.events.slice(0, 3);

  return (
    <div className="flex flex-col gap-[22px]">
      <Link
        href="/contracts"
        className="text-mute hover:text-ink -mb-2 inline-flex items-center gap-1.5 self-start text-[13px] font-semibold"
      >
        <ArrowLeft className="size-4" aria-hidden /> Contracts
      </Link>

      {/* The slim bar, once the banner is out of view */}
      <div className="sticky -top-4 z-10 -my-[11px] h-0 md:-top-[22px]">
        <div
          aria-hidden={!floating}
          className={cn(
            "bg-card absolute inset-x-0 top-0 flex items-center gap-3 rounded-b-[24px] py-2.5 pr-2.5 pl-3 shadow-[0_8px_28px_rgb(20_20_18/0.1)] transition-[opacity,transform] duration-200 motion-reduce:transition-none",
            floating
              ? "translate-y-0 opacity-100"
              : "pointer-events-none invisible -translate-y-2.5 opacity-0",
          )}
        >
          <Link
            href="/contracts"
            aria-label="Back to contracts"
            className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Link>
          <div className="min-w-0 flex-1 leading-tight">
            <b className="block truncate text-[15px] font-bold">{title || c.title}</b>
            <small className="text-mute hidden text-xs md:block">
              {CONTRACT_STATUS_LABEL[c.status]} · {c.accountName}
            </small>
          </div>
          <span className="hidden text-[17px] font-bold whitespace-nowrap tabular-nums md:block">
            {fmt.money(c.annualValue)}
          </span>
          <span className="hidden md:contents">
            {pdfLink(
              "bg-soft hover:bg-line inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap disabled:opacity-50",
            )}
          </span>
          {can("send") && !sending && (
            <AppButton size="sm" icon={Send} onClick={startSend}>
              Send
            </AppButton>
          )}
        </div>
      </div>

      <header
        ref={banner}
        className="bg-ink text-shell flex flex-col gap-[26px] rounded-[30px] p-5 md:p-[30px]"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-7 gap-y-4">
          <div className="min-w-0 flex-1 basis-[320px]">
            <p className="flex items-center gap-2 text-[13px] font-semibold">
              <span
                aria-hidden
                className={cn(
                  "size-2 rounded-full",
                  c.status === "VOIDED" || c.status === "TERMINATED" || c.status === "EXPIRED"
                    ? "bg-shell/50"
                    : "bg-signal",
                )}
              />
              <span data-contract-status>{CONTRACT_STATUS_LABEL[c.status]}</span>
              <span className="opacity-60">· {c.templateName}</span>
            </p>
            {editable ? (
              <input
                aria-label="Contract title"
                value={title}
                maxLength={160}
                onChange={(e) => change({ title: e.target.value })}
                onBlur={() => !title.trim() && change({ title: c.title })}
                className="hover:border-shell/30 focus:border-shell mt-3 w-full border-b-2 border-transparent bg-transparent pb-0.5 text-2xl leading-[1.14] font-bold tracking-[-0.015em] text-ellipsis outline-none md:text-[32px]"
              />
            ) : (
              <h1 className="mt-3 text-2xl leading-[1.14] font-bold tracking-[-0.015em] md:text-[32px]">
                {c.title}
              </h1>
            )}
            <p className="mt-2 text-sm leading-normal opacity-[0.62]">
              <Link href={`/accounts?open=${c.accountId}`} className="hover:underline">
                {c.accountName}
              </Link>
              {c.opportunityId && c.opportunityName && (
                <>
                  {" · from "}
                  <Link href={`/pipeline?open=${c.opportunityId}`} className="hover:underline">
                    {c.opportunityName}
                  </Link>
                </>
              )}
            </p>
          </div>
          <p className="text-[34px] leading-none font-bold tabular-nums md:text-right md:text-[46px]">
            <span data-contract-value>{fmt.money(c.annualValue)}</span>
            <small className="mt-2 block text-[13px] font-medium opacity-60">a year</small>
          </p>
        </div>

        {c.status !== "VOIDED" && <BannerProgress status={c.status} />}

        <div className="flex flex-wrap items-center justify-between gap-3.5">
          <div className="min-w-0 flex-1 basis-[260px]">
            <p data-status-title className="text-lg font-semibold">
              {words.title}
            </p>
            {words.context && <p className="text-[13px] opacity-[0.62]">{words.context}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pdfLink(GHOST_ON_INK)}
            {primary}
            {can("renew") && !c.renewal && (
              <button
                type="button"
                onClick={() => setDialog("renew")}
                className={cn(
                  "inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold whitespace-nowrap",
                  signedLink ? "bg-shell text-ink hover:opacity-90" : "bg-signal text-signal-fg",
                )}
              >
                <Repeat className="size-4" aria-hidden /> Renew
              </button>
            )}
            {signedLink}
          </div>
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-[22px] xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Side panel: first on a phone, beside the sheet on a wide screen */}
        <aside className="flex min-w-0 flex-col gap-3.5 xl:sticky xl:top-[52px] xl:order-last">
          {sending && (
            <div ref={sendBox}>
              <SendForm
                contractId={c.id}
                prepare={ensurePdf}
                suggested={
                  values.customerSignatory?.trim()
                    ? { name: values.customerSignatory.trim() }
                    : null
                }
                onCancel={() => setSending(false)}
                onSent={() => {
                  setSending(false);
                  router.refresh();
                }}
              />
            </div>
          )}

          {c.status === "DRAFT" && <SummaryCard contract={c} />}

          <section aria-label="Signers" className={CARD}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Signers</h2>
                <p className="text-mute text-xs">
                  {c.signers.length
                    ? waiting
                      ? "They sign in this order"
                      : "Everyone has signed"
                    : c.status === "DRAFT"
                      ? "Added when you send it"
                      : "None on record"}
                </p>
              </div>
              {c.signers.length > 0 && (
                <span
                  aria-label={`${signed} of ${c.signers.length} signed`}
                  className="grid size-[54px] shrink-0 place-items-center rounded-full"
                  style={{
                    background: `conic-gradient(var(--ink) ${(signed / c.signers.length) * 100}%, var(--line) 0)`,
                  }}
                >
                  <span className="bg-card grid size-[42px] place-items-center rounded-full text-[13px] font-bold tabular-nums">
                    {signed}/{c.signers.length}
                  </span>
                </span>
              )}
            </div>
            {c.signers.length === 0 ? (
              <p className="bg-soft text-mute rounded-[14px] p-3.5 text-[13px]">
                {c.status === "DRAFT"
                  ? "Nobody yet. You name the signers when you send the contract."
                  : "This contract was not signed through BalloCRM, so no signers are recorded."}
              </p>
            ) : (
              <div className="flex flex-col">
                {c.signers.map((s) => (
                  <SignerRow
                    key={s.id}
                    signer={s}
                    canResend={can("resend") && (s.state === "ready" || s.state === "expired")}
                    busy={busy}
                    onResend={() =>
                      act(
                        () => resendLinkAction(c.id, s.id),
                        () => {
                          notify.success(`New link sent to ${s.email}`);
                          router.refresh();
                        },
                      )
                    }
                  />
                ))}
              </div>
            )}
          </section>

          <section aria-label="Term" className={CARD}>
            <h2 className="mb-3 text-base font-semibold">Term</h2>
            <div className="bg-line h-2 overflow-hidden rounded-full" aria-hidden>
              <i className="bg-ink block h-full rounded-full" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-mute mt-2 flex justify-between gap-2 text-xs">
              <span>
                From <b className="text-ink font-semibold">{fmt.day(c.startDate)}</b>
              </span>
              <span>
                to <b className="text-ink font-semibold">{fmt.day(c.endDate)}</b>
              </span>
            </p>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-2.5 text-sm">
              {values.paymentTerms?.trim() && (
                <>
                  <dt className="text-mute">Billing</dt>
                  <dd className="text-right font-semibold">{values.paymentTerms}</dd>
                </>
              )}
              <dt className="text-mute">Template</dt>
              <dd className="text-right font-semibold">
                {c.templateName}
                {c.templateVersion ? ` · v${c.templateVersion}` : ""}
              </dd>
              {c.wordingChanged && (
                <>
                  <dt className="text-mute">Wording</dt>
                  <dd className="text-right font-semibold">Edited on this contract</dd>
                </>
              )}
              {c.opportunityId && c.opportunityName && (
                <>
                  <dt className="text-mute">Deal</dt>
                  <dd className="min-w-0 text-right font-semibold">
                    <Link
                      href={`/pipeline?open=${c.opportunityId}`}
                      className="underline underline-offset-[3px]"
                    >
                      {c.opportunityName}
                    </Link>
                  </dd>
                </>
              )}
              {c.accountingRef && (
                <>
                  <dt className="text-mute">Invoice draft</dt>
                  <dd className="min-w-0 text-right font-semibold break-words">
                    {c.accountingRef}
                  </dd>
                </>
              )}
            </dl>
            {(c.renewedFrom || c.renewal) && (
              <div className="mt-4 flex flex-col gap-1.5 text-sm">
                {c.renewedFrom && (
                  <Link
                    href={`/contracts/${c.renewedFrom.id}`}
                    className="bg-soft hover:bg-line flex items-center gap-2 rounded-[14px] px-3 py-2.5"
                  >
                    <Repeat className="text-mute size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">Renews {c.renewedFrom.title}</span>
                  </Link>
                )}
                {c.renewal && (
                  <Link
                    href={`/contracts/${c.renewal.id}`}
                    className="bg-soft hover:bg-line flex items-center gap-2 rounded-[14px] px-3 py-2.5"
                  >
                    <Repeat className="text-mute size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">Renewed by {c.renewal.title}</span>
                    <Pill>{CONTRACT_STATUS_LABEL[c.renewal.status]}</Pill>
                  </Link>
                )}
              </div>
            )}
          </section>

          {c.events.length > 0 && (
            <section aria-label="Activity" className={CARD}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold">Activity</h2>
                {c.events.length > 3 && (
                  <button
                    type="button"
                    aria-expanded={allActivity}
                    onClick={() => setAllActivity((v) => !v)}
                    className="text-mute hover:text-ink text-[13px] font-semibold"
                  >
                    {allActivity ? "Latest only" : `All ${c.events.length}`}
                  </button>
                )}
              </div>
              <ol className="flex flex-col gap-2 text-sm" aria-label="Contract activity">
                {events.map((e, i) => (
                  <li key={`${e.at}-${i}`} className="flex gap-3">
                    <time className="text-mute w-[84px] shrink-0 text-xs leading-[21px] tabular-nums">
                      {fmt.date(e.at)}
                    </time>
                    <span className="min-w-0">{e.text}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {canSend && (
            <div className="flex flex-wrap gap-1.5" aria-label="Contract actions">
              {can("duplicate") && (
                <AppButton
                  variant="tertiary"
                  size="sm"
                  icon={CopyPlus}
                  disabled={busy}
                  className="bg-card"
                  onClick={() =>
                    act(
                      () => duplicateContractAction(c.id),
                      (id) => {
                        notify.success("Copied as a new draft");
                        router.push(`/contracts/${id}`);
                      },
                    )
                  }
                >
                  Duplicate
                </AppButton>
              )}
              {can("void") && (
                <AppButton
                  variant="destructive"
                  size="sm"
                  icon={XCircle}
                  onClick={() => setDialog("void")}
                >
                  Cancel contract
                </AppButton>
              )}
              {can("terminate") && (
                <AppButton
                  variant="destructive"
                  size="sm"
                  icon={Ban}
                  onClick={() => setDialog("terminate")}
                >
                  Terminate
                </AppButton>
              )}
              {can("delete") && (
                <AppButton
                  variant="destructive"
                  size="sm"
                  icon={Trash2}
                  onClick={() => setDialog("delete")}
                >
                  Delete draft
                </AppButton>
              )}
            </div>
          )}
        </aside>

        {/* The contract */}
        <div className="mx-auto w-full max-w-[820px] min-w-0">
          {editable && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2">
              <p className="text-mute min-w-0 flex-1 basis-60 text-[13px] leading-normal">
                {wording ? (
                  wordingMissing.length ? (
                    <span className="text-danger">
                      Keep {wordingMissing.map((f) => fieldDef(f).label.toLowerCase()).join(", ")}{" "}
                      in the text: they set the contract&apos;s value and dates.
                    </span>
                  ) : (
                    "Editing the wording. The values are locked while you do; press Enter for a new paragraph."
                  )
                ) : (
                  <>
                    <span data-save-state className="text-ink mr-1.5 font-semibold">
                      {problems
                        ? `${problems} ${problems === 1 ? "value needs" : "values need"} attention`
                        : saving === "saving"
                          ? "Saving…"
                          : saving === "saved"
                            ? "Saved just now"
                            : saving === "error"
                              ? "Not saved"
                              : "Draft"}
                    </span>
                    {problems
                      ? (Object.values(errors)[0] ?? "")
                      : "Type straight into the highlighted values."}
                  </>
                )}
              </p>
              {wording ? (
                <div className="flex gap-2">
                  <AppButton
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setDraftBody(c.body);
                      setWording(false);
                    }}
                  >
                    Cancel
                  </AppButton>
                  <AppButton
                    size="sm"
                    icon={Check}
                    loading={busy}
                    disabled={wordingMissing.length > 0 || draftBody.trim().length < 20}
                    onClick={saveWording}
                  >
                    Save wording
                  </AppButton>
                </div>
              ) : (
                canReword && (
                  <AppButton
                    variant="tertiary"
                    size="sm"
                    icon={PenLine}
                    className="bg-card"
                    disabled={problems > 0 || busy}
                    title={problems ? "Fill the values first" : undefined}
                    onClick={async () => {
                      await flush();
                      setDraftBody(c.body);
                      setSending(false);
                      setWording(true);
                    }}
                  >
                    Edit wording
                  </AppButton>
                )
              )}
            </div>
          )}

          <Sheet ref={sheet} data-contract-text>
            {editable && wording ? (
              <SheetEditor
                initialBody={c.body}
                onChange={setDraftBody}
                tokenClass={TOKEN_VALUE}
                label={(f) => display[f] || fieldDef(f).label}
              />
            ) : editable ? (
              <FillSheet
                body={c.body}
                values={values}
                display={display}
                errors={errors}
                onChange={(name, v) => change({ values: { ...values, [name]: v } })}
              />
            ) : (
              <SheetBlocks body={c.text} inline={readInline} />
            )}
            <SignatureBlocks contract={c} />
          </Sheet>
          <p className="text-mute mt-3.5 text-center text-xs">
            {c.templateName}
            {c.templateVersion ? ` · version ${c.templateVersion}` : ""}
            {c.wordingChanged ? " · wording edited on this contract" : ""}
            {c.status !== "DRAFT" ? " · locked since it was sent" : ""}
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        destructive
        title={`Delete ${c.title}?`}
        description="The draft and its PDF are removed. Nothing has been sent, so nobody else is affected."
        actionLabel="Delete draft"
        busyLabel="Deleting…"
        busy={busy}
        onConfirm={() => {
          pending.current = null;
          clearTimeout(timer.current);
          act(
            () => deleteDraftAction(c.id),
            () => {
              notify.success("Draft deleted");
              router.push("/contracts");
            },
          );
        }}
      />
      <ConfirmDialog
        open={dialog === "void"}
        onOpenChange={(o) => !o && setDialog(null)}
        destructive
        icon={XCircle}
        title="Cancel this contract?"
        description="Every signing link stops working, and signers who were emailed and haven't signed are told."
        actionLabel="Cancel contract"
        busyLabel="Cancelling…"
        busy={busy}
        actionDisabled={reason.trim().length < 3}
        onConfirm={() =>
          act(
            () => voidContractAction(c.id, { reason }),
            () => {
              notify.success("Contract cancelled");
              router.refresh();
            },
          )
        }
      >
        <PillField
          className="mt-3"
          label="Reason"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "terminate"}
        onOpenChange={(o) => !o && setDialog(null)}
        destructive
        icon={Ban}
        title="Terminate this contract?"
        description="It ends today, before its end date. It drops out of live value and renewals."
        actionLabel="Terminate"
        busyLabel="Terminating…"
        busy={busy}
        actionDisabled={reason.trim().length < 3}
        onConfirm={() =>
          act(
            () => terminateContractAction(c.id, { reason }),
            () => {
              notify.success("Contract terminated");
              router.refresh();
            },
          )
        }
      >
        <PillField
          className="mt-3"
          label="Reason"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "renew"}
        onOpenChange={(o) => !o && setDialog(null)}
        icon={Repeat}
        title="Renew this contract?"
        description={`A new draft starts the day after ${fmt.day(c.endDate)}, for the same length and terms. You can edit it before sending.`}
        actionLabel="Create renewal"
        busyLabel="Creating…"
        busy={busy}
        onConfirm={() =>
          act(
            () => renewContractAction(c.id, { createDeal: canCreateDeals && createDeal }),
            (data) => {
              notify.success(
                data.dealId ? "Renewal draft and deal created" : "Renewal draft created",
              );
              router.push(`/contracts/${data.id}`);
            },
          )
        }
      >
        {canCreateDeals && (
          <label className="mt-4 flex items-center gap-2.5 text-sm">
            <KitCheckbox checked={createDeal} onChange={() => setCreateDeal((v) => !v)} />
            Also add a renewal deal to the pipeline
          </label>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** Draft, Sent, Partially signed, Signed: in lime on the dark banner. */
function BannerProgress({ status }: { status: ContractDetail["status"] }) {
  const at = stepIndex(status);
  return (
    <ol aria-label="Contract progress" className="grid grid-cols-4 gap-1.5">
      {CONTRACT_STEPS.map((step, i) => {
        const done = i < at || (i === at && step === "SIGNED");
        const current = i === at && !done;
        return (
          <li
            key={step}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex min-w-0 flex-col gap-1.5 text-xs font-semibold",
              done || current ? "text-shell" : "text-shell/50",
            )}
          >
            <span className="bg-shell/20 relative h-2 overflow-hidden rounded-full">
              {done && <span className="bg-signal absolute inset-0" />}
              {current && (
                <span className="bg-signal absolute inset-y-0 left-0 w-[45%] rounded-full motion-safe:animate-pulse" />
              )}
            </span>
            <span className="flex items-center gap-1">
              {done && <Check className="size-3 shrink-0" aria-hidden />}
              <span className="truncate">{CONTRACT_STATUS_LABEL[step]}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const HAND = "font-['Snell_Roundhand','Segoe_Script','Brush_Script_MT',cursive]";

/** Where each party signs, at the foot of the sheet. */
function SignatureBlocks({ contract: c }: { contract: ContractDetail }) {
  const fmt = useFormat();
  const boxes = c.signers.length
    ? c.signers.map((s) => ({
        key: s.id,
        name: s.name,
        detail: s.signedAt ? `Signed ${fmt.date(s.signedAt)}` : s.email,
        signed: !!s.signedAt,
        wait: c.status === "VOIDED" ? "Cancelled before signing" : "Waiting to sign",
      }))
    : [
        {
          key: "customer",
          name: c.values.customerSignatory?.trim() || "Customer signatory",
          detail: c.values.customerTitle?.trim() || c.accountName,
          signed: false,
          wait: c.status === "DRAFT" ? "Not sent yet" : "Signed outside BalloCRM",
        },
      ];
  return (
    <div
      aria-label="Signatures"
      className="mt-[26px] grid gap-x-7 gap-y-[18px] md:grid-cols-2"
      data-signatures
    >
      {boxes.map((b) => (
        <div key={b.key} className="text-mute flex min-w-0 flex-col text-xs leading-normal">
          {b.signed ? (
            <span
              className={cn(
                HAND,
                "border-ink text-ink flex h-[46px] items-end truncate border-b-[1.5px] pb-1 text-[32px] leading-none font-semibold",
              )}
            >
              {b.name}
            </span>
          ) : (
            <span className="border-bar2 flex h-[46px] items-end border-b-[1.5px] border-dashed pb-1">
              {b.wait}
            </span>
          )}
          <b className="text-ink mt-2 text-sm">{b.name}</b>
          <span className="truncate">{b.detail}</span>
        </div>
      ))}
    </div>
  );
}

function SignerRow({
  signer: s,
  canResend,
  busy,
  onResend,
}: {
  signer: SignerView;
  canResend: boolean;
  busy: boolean;
  onResend: () => void;
}) {
  const fmt = useFormat();
  const detail = s.signedAt
    ? null
    : [
        s.viewedAt
          ? `Opened ${fmt.date(s.viewedAt, { year: false })}`
          : s.sentAt
            ? "Not opened yet"
            : null,
        s.reminderCount ? `${s.reminderCount} reminder${s.reminderCount === 1 ? "" : "s"}` : null,
        s.expiresAt && s.state === "ready"
          ? `link until ${fmt.date(s.expiresAt, { year: false })}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <div
      data-signer
      className="border-line flex flex-wrap items-center gap-x-3 gap-y-2 border-b py-2.5 first:pt-0 last:border-0 last:pb-0"
    >
      <EntityAvatar name={s.name} size={40} />
      <span className="min-w-0 flex-1 basis-24">
        <span className="block text-sm font-semibold">{s.name}</span>
        <span className="text-mute block text-xs [overflow-wrap:anywhere]">{s.email}</span>
        {detail && <span className="text-mute block text-xs">{detail}</span>}
      </span>
      {s.signedAt ? (
        <Pill strong>Signed {fmt.date(s.signedAt, { year: false })}</Pill>
      ) : (
        <Pill className={cn(s.state === "expired" && "border-danger text-danger")}>
          {SIGNER_PILL[s.state]}
        </Pill>
      )}
      {(s.link || canResend) && (
        <span className="flex basis-full flex-wrap gap-1.5 pl-[52px]">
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
          {canResend && (
            <AppButton variant="tertiary" size="sm" icon={Mail} disabled={busy} onClick={onResend}>
              {s.state === "expired" ? "Send new link" : "Resend"}
            </AppButton>
          )}
        </span>
      )}
    </div>
  );
}

/** Brutus's summary and the rule-based flags, for a draft before it is sent. */
function SummaryCard({ contract: c }: { contract: ContractDetail }) {
  const [summary, setSummary] = useState<{ text: string; ai: boolean } | null | "error">(null);
  const [busy, startBusy] = useTransition();

  useEffect(() => {
    let live = true;
    contractSummaryAction(c.id).then((res) => {
      if (live) setSummary(res.ok ? res.data : "error");
    });
    return () => {
      live = false;
    };
  }, [c.id, c.text]);

  return (
    <section aria-label="Before you send" className={cn(CARD, "flex flex-col gap-3")}>
      <div className="flex items-center gap-2">
        <span className="bg-signal text-signal-fg grid size-8 place-items-center rounded-full">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <h2 className="flex-1 text-base font-semibold">Before you send</h2>
        {summary && summary !== "error" && summary.ai && (
          <AppButton
            variant="ghost"
            size="sm"
            icon={RefreshCw}
            loading={busy}
            aria-label="Write the summary again"
            onClick={() =>
              startBusy(async () => {
                const res = await contractSummaryAction(c.id, true);
                if (res.ok) setSummary(res.data);
                else notify.error(res.error.message);
              })
            }
          >
            Again
          </AppButton>
        )}
      </div>
      {summary === null ? (
        <div aria-busy className="flex flex-col gap-1.5" aria-label="Writing the summary">
          <span className="bg-soft h-3 w-full animate-pulse rounded-full" />
          <span className="bg-soft h-3 w-4/5 animate-pulse rounded-full" />
        </div>
      ) : summary === "error" ? (
        <p className="text-mute text-sm">The summary isn&apos;t available right now.</p>
      ) : (
        <p className="text-sm leading-relaxed" data-contract-summary>
          {summary.text}
          {summary.ai && <span className="text-mute ml-1 text-xs">· Brutus</span>}
        </p>
      )}
      {c.risks.length > 0 ? (
        <ul className="flex flex-col gap-1.5" aria-label="Terms to check">
          {c.risks.map((r) => (
            <li key={r.key} className="flex items-start gap-2 text-sm">
              <TriangleAlert
                aria-hidden
                className={cn(
                  "mt-0.5 size-4 shrink-0",
                  r.level === "high" ? "text-danger" : "text-mute",
                )}
              />
              <span>
                <span className="sr-only">{r.level === "high" ? "Important: " : "Check: "}</span>
                {r.text}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-mute text-xs">No terms stand out from the standard ones.</p>
      )}
    </section>
  );
}

function SendForm({
  contractId,
  prepare,
  suggested,
  onCancel,
  onSent,
}: {
  contractId: string;
  /** Makes the PDF from the sheet as it is now; false when that failed. */
  prepare: () => Promise<boolean>;
  suggested: { name: string } | null;
  onCancel: () => void;
  onSent: () => void;
}) {
  const [signers, setSigners] = useState([{ name: suggested?.name ?? "", email: "" }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, startBusy] = useTransition();
  const edit = (i: number, key: "name" | "email", v: string) =>
    setSigners((cur) => cur.map((x, j) => (j === i ? { ...x, [key]: v } : x)));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startBusy(async () => {
      if (!(await prepare())) return;
      const res = await sendContractAction(contractId, { signers });
      if (res.ok) {
        notify.success("Sent to the first signer");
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
      className="bg-card border-ink flex flex-col gap-1 rounded-[24px] border-[1.5px] p-5"
    >
      <h2 className="text-base font-semibold">Who signs, in order</h2>
      <p className="text-mute text-xs">
        Signer 1 is emailed now; each next signer when the one before has signed. Links work for 30
        days.
      </p>
      {signers.map((s, i) => (
        <div key={i} className="relative">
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
              className="text-mute hover:text-danger absolute top-0 right-1 grid size-6 place-items-center"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      ))}
      {(errors.signers || errors._form) && (
        <p className="text-danger text-xs">{errors.signers ?? errors._form}</p>
      )}
      <div className="flex flex-wrap justify-between gap-2 pt-3">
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
