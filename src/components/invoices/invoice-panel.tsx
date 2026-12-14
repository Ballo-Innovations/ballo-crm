"use client";

// E21-16: one invoice: its lines and totals, what has been paid, and the actions its status
// allows (send, take a payment, void, delete a draft).

import { useState, useTransition } from "react";
import { Ban, FileDown, Pencil, Send, Trash2, Wallet } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { PaymentForm } from "@/components/payments/payment-form";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { Pill } from "@/components/shared/pills";
import {
  deleteInvoiceAction,
  sendInvoiceAction,
  voidInvoiceAction,
} from "@/modules/invoices/actions";
import { INVOICE_STATE_LABEL, canVoid, isEditable, taxRateLabel } from "@/modules/invoices/service";
import type { InvoiceDetail, InvoiceSources } from "@/modules/invoices/types";
import { PAYMENT_STATUS_LABEL, methodLabel } from "@/modules/payments/service";

import { InvoiceForm } from "./invoice-form";

const NO_SOURCES: InvoiceSources = { quotes: [], contracts: [] };

export function InvoicePanel({
  invoice,
  mobileMoney,
  onChanged,
  onDeleted,
}: {
  invoice: InvoiceDetail;
  mobileMoney: boolean;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const fmt = useFormat();
  const [mode, setMode] = useState<"view" | "edit" | "pay">("view");
  const [confirm, setConfirm] = useState<"send" | "void" | "delete" | null>(null);
  const [busy, start] = useTransition();
  const owing = Math.max(0, invoice.total - invoice.amountPaid);
  const money = (minor: number) => fmt.money(minor);

  function act(
    action: (id: string) => Promise<{ ok: boolean; error?: { message: string } }>,
    done: string,
    after: () => void = onChanged,
  ) {
    start(async () => {
      const res = await action(invoice.id).catch(() => null);
      setConfirm(null);
      if (res?.ok) {
        notify.success(done);
        after();
      } else notify.error(res?.error?.message ?? "That didn't save. Try again.");
    });
  }

  if (mode === "edit") {
    return (
      <InvoiceForm
        invoice={invoice}
        sources={NO_SOURCES}
        onCancel={() => setMode("view")}
        onSaved={() => {
          setMode("view");
          onChanged();
        }}
      />
    );
  }
  if (mode === "pay") {
    return (
      <PaymentForm
        target={{
          kind: "invoice",
          id: invoice.id,
          label: `invoice ${invoice.number}, ${invoice.account.name}`,
          amount: owing,
        }}
        mobileMoney={mobileMoney}
        onCancel={() => setMode("view")}
        onDone={() => {
          setMode("view");
          onChanged();
        }}
      />
    );
  }

  const strong = invoice.state === "PAID" || invoice.state === "OVERDUE";
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill strong={strong}>{INVOICE_STATE_LABEL[invoice.state]}</Pill>
        <span className="text-mute">
          {`Issued ${fmt.day(invoice.issueDate, { year: true })} · Due ${fmt.day(invoice.dueDate, { year: true })}`}
          {invoice.daysOverdue > 0 &&
            ` · ${invoice.daysOverdue} ${invoice.daysOverdue === 1 ? "day" : "days"} late`}
        </span>
      </div>
      {invoice.source && (
        <p className="text-mute -mt-2 text-sm">{`Raised from ${invoice.source}.`}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {invoice.canEdit && invoice.status === "DRAFT" && (
          <AppButton icon={Send} onClick={() => setConfirm("send")}>
            Mark as sent
          </AppButton>
        )}
        {invoice.canEdit && invoice.status === "SENT" && (
          <AppButton icon={Wallet} onClick={() => setMode("pay")}>
            Take a payment
          </AppButton>
        )}
        <a
          href={`/invoices/${invoice.id}/pdf`}
          target="_blank"
          rel="noreferrer"
          className="border-ink hover:bg-soft inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] px-5 text-sm font-semibold"
        >
          <FileDown aria-hidden className="size-4" />
          PDF
        </a>
        {invoice.canEdit && isEditable(invoice.status) && (
          <AppButton variant="secondary" icon={Pencil} onClick={() => setMode("edit")}>
            Edit
          </AppButton>
        )}
        {invoice.canEdit &&
          canVoid(invoice.status) &&
          invoice.status !== "DRAFT" &&
          invoice.amountPaid === 0 && (
            <AppButton variant="tertiary" icon={Ban} onClick={() => setConfirm("void")}>
              Void
            </AppButton>
          )}
        {invoice.canEdit && invoice.status === "DRAFT" && (
          <AppButton variant="destructive" icon={Trash2} onClick={() => setConfirm("delete")}>
            Delete
          </AppButton>
        )}
      </div>

      <section aria-label="Lines">
        <ul className="divide-line border-line flex flex-col divide-y border-y">
          {invoice.lines.map((l) => (
            <li key={l.id} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="font-medium">{l.description}</span>
                <span className="text-mute">{` · ${l.quantity} x ${money(l.unitPrice)}`}</span>
              </span>
              <span className="font-semibold tabular-nums">{money(l.amount)}</span>
            </li>
          ))}
        </ul>
        <dl className="ml-auto grid w-full max-w-[280px] grid-cols-[1fr_auto] gap-x-5 gap-y-1.5 pt-3 text-sm">
          <dt className="text-mute">Subtotal</dt>
          <dd className="text-right tabular-nums">{money(invoice.subtotal)}</dd>
          {invoice.taxRateBps > 0 && (
            <>
              <dt className="text-mute">{`Tax (${taxRateLabel(invoice.taxRateBps)})`}</dt>
              <dd className="text-right tabular-nums">{money(invoice.tax)}</dd>
            </>
          )}
          <dt className="font-semibold">Total</dt>
          <dd className="text-right font-semibold tabular-nums">{money(invoice.total)}</dd>
          {invoice.amountPaid > 0 && (
            <>
              <dt className="text-mute">Paid</dt>
              <dd className="text-right tabular-nums">{money(invoice.amountPaid)}</dd>
              <dt className="font-semibold">Still owing</dt>
              <dd className="text-right font-semibold tabular-nums">{money(owing)}</dd>
            </>
          )}
        </dl>
      </section>

      {invoice.notes && (
        <section aria-label="Notes" className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">Notes</h3>
          <p className="text-sm whitespace-pre-wrap">{invoice.notes}</p>
        </section>
      )}

      {invoice.status !== "DRAFT" && (
        <section aria-label="Payments" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Payments</h3>
          {invoice.payments.length === 0 ? (
            <p className="text-mute text-sm">No payments yet.</p>
          ) : (
            <ul className="divide-line flex flex-col divide-y">
              {invoice.payments.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium">
                      {fmt.day(p.paidAt ?? p.createdAt, { year: true })}
                    </span>
                    <span className="text-mute">{` · ${methodLabel(p.method)} · ${PAYMENT_STATUS_LABEL[p.status as keyof typeof PAYMENT_STATUS_LABEL] ?? p.status}`}</span>
                    {p.receiptNumber && (
                      <span className="text-mute">{` · ${p.receiptNumber}`}</span>
                    )}
                  </span>
                  <span className="font-semibold tabular-nums">{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirm === "send"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Mark invoice ${invoice.number} as sent?`}
        description="It can no longer be changed, and it counts as owed from now. Download the PDF to send it to the customer."
        actionLabel="Mark as sent"
        icon={Send}
        busy={busy}
        onConfirm={() => act(sendInvoiceAction, `Invoice ${invoice.number} marked as sent`)}
      />
      <ConfirmDialog
        open={confirm === "void"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Void invoice ${invoice.number}?`}
        description="It stops counting as owed and keeps its number. This cannot be undone."
        actionLabel="Void invoice"
        destructive
        icon={Ban}
        busy={busy}
        onConfirm={() => act(voidInvoiceAction, `Invoice ${invoice.number} voided`)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete draft ${invoice.number}?`}
        description="The draft is removed. This cannot be undone."
        actionLabel="Delete"
        destructive
        busy={busy}
        onConfirm={() => act(deleteInvoiceAction, `Draft ${invoice.number} deleted`, onDeleted)}
      />
    </div>
  );
}
