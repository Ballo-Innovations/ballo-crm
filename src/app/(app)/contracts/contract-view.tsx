"use client";

import { useEffect, useState, useTransition } from "react";
import {
  Ban,
  Copy,
  CopyPlus,
  Download,
  FileText,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Send,
  Sparkles,
  Trash2,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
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
  voidContractAction,
  decideApprovalAction,
  requestApprovalAction,
} from "@/modules/contracts/actions";
import { canDo, canSendAfterApproval } from "@/modules/contracts/service";
import {
  CONTRACT_STATUS_LABEL,
  type ContractDetail,
  type SignerView,
} from "@/modules/contracts/types";

import { ContractProgress, ContractText } from "./contract-parts";

type Dialog = null | "delete" | "void" | "terminate" | "renew";

/** The status card's words for each status. */
function statusCard(
  c: ContractDetail,
  waiting: number,
  fmt: Formatter,
): { title: string; context: string } {
  switch (c.status) {
    case "DRAFT":
      return c.hasPdf
        ? { title: "The PDF is ready", context: "Add the signers and send it for signature." }
        : { title: "Generate the PDF", context: "The PDF is what the signers read and sign." };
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
      return {
        title: `Ended on ${fmt.day(c.endDate)}`,
        context: "Renew it to start a new term.",
      };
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

export function ContractView({
  contract: c,
  canSend,
  canCreateDeals,
  onEdit,
  onOpen,
}: {
  contract: ContractDetail;
  canSend: boolean;
  canCreateDeals: boolean;
  onEdit: () => void;
  onOpen: (id: string | null) => void;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const [busy, startBusy] = useTransition();
  const [sending, setSending] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState("");
  const [createDeal, setCreateDeal] = useState(canCreateDeals);
  const [storageError, setStorageError] = useState<string | null>(null);
  const waiting = c.signers.filter((s) => !s.signedAt).length;
  const card = statusCard(c, waiting, fmt);
  const can = (a: Parameters<typeof canDo>[1]) => canSend && canDo(c.status, a);
  const approved = !c.approval || canSendAfterApproval(c.approval.state);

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
        <span className="text-[22px] font-bold tabular-nums">{fmt.money(c.annualValue)}</span>
      </div>

      {c.status !== "VOIDED" && <ContractProgress status={c.status} />}

      <div className="bg-ink text-shell flex flex-wrap items-center gap-4 rounded-[22px] px-5 py-[18px]">
        <div className="min-w-[200px] flex-1">
          <p className="text-xs font-semibold tracking-[0.07em] uppercase opacity-60">
            {CONTRACT_STATUS_LABEL[c.status]}
          </p>
          <p data-status-title className="my-0.5 text-xl font-semibold">
            {card.title}
          </p>
          {card.context && <p className="text-[13px] opacity-75">{card.context}</p>}
        </div>
        {can("generate") && !c.hasPdf && (
          <AppButton variant="hero" icon={FileText} loading={busy} onClick={generate}>
            Generate PDF
          </AppButton>
        )}
        {c.hasPdf &&
          (c.status === "DRAFT" || c.status === "SENT" || c.status === "PARTIALLY_SIGNED") && (
            <a
              href={`/contracts/${c.id}/pdf`}
              target="_blank"
              rel="noreferrer"
              className="border-shell/40 hover:bg-shell/10 inline-flex h-11 items-center gap-2 rounded-full border px-5 text-sm font-semibold"
            >
              <Download className="size-4" aria-hidden /> Download PDF
            </a>
          )}
        {can("send") && approved && c.hasPdf && !sending && (
          <AppButton variant="hero" icon={Send} onClick={() => setSending(true)}>
            Send for signature
          </AppButton>
        )}
        {can("renew") && !c.renewal && (
          <AppButton variant="hero" icon={Repeat} onClick={() => setDialog("renew")}>
            Renew
          </AppButton>
        )}
        {c.hasSignedPdf &&
          (c.status === "SIGNED" ||
            c.status === "ACTIVE" ||
            c.status === "EXPIRED" ||
            c.status === "TERMINATED") && (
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

      {(c.renewedFrom || c.renewal) && (
        <div className="flex flex-col gap-1.5 text-sm">
          {c.renewedFrom && (
            <button
              type="button"
              onClick={() => onOpen(c.renewedFrom!.id)}
              className="bg-soft hover:bg-line flex items-center gap-2 rounded-[14px] px-3 py-2.5 text-left"
            >
              <Repeat className="text-mute size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Renews {c.renewedFrom.title}</span>
            </button>
          )}
          {c.renewal && (
            <button
              type="button"
              onClick={() => onOpen(c.renewal!.id)}
              className="bg-soft hover:bg-line flex items-center gap-2 rounded-[14px] px-3 py-2.5 text-left"
            >
              <Repeat className="text-mute size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Renewed by {c.renewal.title}</span>
              <Pill>{CONTRACT_STATUS_LABEL[c.renewal.status]}</Pill>
            </button>
          )}
        </div>
      )}

      {storageError && (
        <p
          role="alert"
          className="border-danger text-danger rounded-[18px] border-[1.5px] px-4 py-3 text-sm"
        >
          {storageError} The contract is still a draft.
        </p>
      )}

      {c.approval && <ApprovalCard contractId={c.id} approval={c.approval} canRequest={canSend} />}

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

      {canSend && (
        <div className="flex flex-wrap gap-1.5" aria-label="Contract actions">
          {can("edit") && (
            <AppButton variant="tertiary" size="sm" icon={Pencil} onClick={onEdit}>
              Edit draft
            </AppButton>
          )}
          {can("duplicate") && (
            <AppButton
              variant="tertiary"
              size="sm"
              icon={CopyPlus}
              disabled={busy}
              onClick={() =>
                act(
                  () => duplicateContractAction(c.id),
                  (id) => {
                    notify.success("Copied as a new draft");
                    onOpen(id);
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

      {c.status === "DRAFT" && <SummaryCard contract={c} />}

      <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {[
          ["Start", fmt.day(c.startDate)],
          ["End", fmt.day(c.endDate)],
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
          <h3 className="text-sm font-semibold">Signers, in order</h3>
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
        </section>
      )}

      {c.hasPdf &&
        c.status !== "DRAFT" &&
        c.status !== "SENT" &&
        c.status !== "PARTIALLY_SIGNED" && (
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

      {c.events.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            Activity ({c.events.length})
          </summary>
          <ol className="mt-2 flex flex-col gap-1.5" aria-label="Contract activity">
            {c.events.map((e, i) => (
              <li key={`${e.at}-${i}`} className="flex gap-3 text-sm">
                <span className="text-mute w-[88px] shrink-0 text-xs leading-5 tabular-nums">
                  {fmt.date(e.at)}
                </span>
                <span className="min-w-0">{e.text}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        destructive
        title={`Delete ${c.title}?`}
        description="The draft and its PDF are removed. Nothing has been sent, so nobody else is affected."
        actionLabel="Delete draft"
        busyLabel="Deleting…"
        busy={busy}
        onConfirm={() =>
          act(
            () => deleteDraftAction(c.id),
            () => {
              notify.success("Draft deleted");
              onOpen(null);
            },
          )
        }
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
              onOpen(data.id);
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
      className="bg-soft flex flex-wrap items-center gap-2 rounded-[14px] px-3 py-2.5 text-sm"
    >
      <span className="text-mute w-5 tabular-nums">{s.order}.</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{s.name}</span>
        <span className="text-mute block truncate text-xs">{s.email}</span>
        {detail && <span className="text-mute block text-xs">{detail}</span>}
      </span>
      {s.signedAt ? (
        <Pill strong>Signed {fmt.date(s.signedAt, { year: false })}</Pill>
      ) : (
        <Pill className={cn(s.state === "expired" && "border-danger text-danger")}>
          {SIGNER_PILL[s.state]}
        </Pill>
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
      {canResend && (
        <AppButton variant="tertiary" size="sm" icon={Mail} disabled={busy} onClick={onResend}>
          {s.state === "expired" ? "Send new link" : "Resend"}
        </AppButton>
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
    <section
      aria-label="Before you send"
      className="border-line flex flex-col gap-3 rounded-[22px] border-[1.5px] p-4"
    >
      <div className="flex items-center gap-2">
        <span className="bg-signal text-signal-fg grid size-8 place-items-center rounded-full">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <h3 className="flex-1 text-sm font-semibold">Before you send</h3>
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
      className="border-line flex flex-col gap-2 rounded-[22px] border-[1.5px] p-4"
    >
      <h3 className="text-sm font-semibold">Who signs, in order</h3>
      <p className="text-mute text-xs">
        Signer 1 is emailed now; each next signer when the one before has signed. Links work for 30
        days.
      </p>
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

const APPROVAL_TITLE: Record<NonNullable<ContractDetail["approval"]>["state"], string> = {
  NOT_NEEDED: "No approval needed",
  NEEDED: "Needs a manager's approval",
  PENDING: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Approval rejected",
};

function ApprovalCard({
  contractId,
  approval: a,
  canRequest,
}: {
  contractId: string;
  approval: NonNullable<ContractDetail["approval"]>;
  canRequest: boolean;
}) {
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const asking = canRequest && (a.state === "NEEDED" || a.state === "REJECTED");

  function run(
    work: () => Promise<
      { ok: true } | { ok: false; error: { message: string; fields?: Record<string, string> } }
    >,
    done: string,
  ) {
    setError(null);
    startBusy(async () => {
      const res = await work();
      if (!res.ok) {
        setError(res.error.fields?.comment ?? res.error.message);
        return void notify.error(res.error.message);
      }
      setText("");
      notify.success(done);
      router.refresh();
    });
  }

  let detail: string | null = null;
  if (a.state === "NEEDED")
    detail = "Contracts of this value need a manager to approve them before they are sent.";
  if (a.state === "PENDING")
    detail = `${a.requestedBy ?? "Someone"} asked for approval${a.note ? `: ${a.note}` : "."}`;
  if (a.state === "APPROVED")
    detail = `${a.decidedBy ?? "A manager"} approved it${a.comment ? `: ${a.comment}` : ""}. Generate the PDF and send it.`;
  if (a.state === "REJECTED")
    detail = a.decidedBy
      ? `${a.decidedBy} rejected it: ${a.comment ?? ""}`
      : (a.comment ?? "The request was withdrawn.");

  return (
    <section
      aria-label="Approval"
      className="border-line flex flex-col gap-2 rounded-[22px] border-[1.5px] p-4"
    >
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">{APPROVAL_TITLE[a.state]}</h3>
        <Pill>Approval</Pill>
      </div>
      {detail && <p className="text-mute text-[13px]">{detail}</p>}

      {(asking || a.canDecide) && (
        <label className="flex flex-col gap-1 text-xs font-semibold">
          {a.canDecide ? "Comment (needed to reject)" : "Note for the approver (optional)"}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            maxLength={500}
            aria-invalid={!!error}
            className="border-line bg-shell rounded-[14px] border-[1.5px] px-3 py-2 text-sm font-normal"
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-danger text-xs">
          {error}
        </p>
      )}

      {asking && (
        <div className="flex justify-end">
          <AppButton
            size="sm"
            loading={busy}
            onClick={() =>
              run(() => requestApprovalAction(contractId, { note: text }), "Approval requested")
            }
          >
            {a.state === "REJECTED" ? "Ask again" : "Ask for approval"}
          </AppButton>
        </div>
      )}
      {a.canDecide && (
        <div className="flex justify-end gap-2">
          <AppButton
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() =>
              run(
                () => decideApprovalAction(contractId, { decision: "REJECT", comment: text }),
                "Rejected",
              )
            }
          >
            Reject
          </AppButton>
          <AppButton
            size="sm"
            loading={busy}
            onClick={() =>
              run(
                () => decideApprovalAction(contractId, { decision: "APPROVE", comment: text }),
                "Approved",
              )
            }
          >
            Approve
          </AppButton>
        </div>
      )}
    </section>
  );
}
