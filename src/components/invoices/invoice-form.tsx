"use client";

// E21-16: raise an invoice (from an accepted quote, a signed contract, or by hand with its own
// lines), or change a draft.

import { useRef, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { LinkPicker } from "@/components/recordtypes/link-picker";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { createInvoiceAction, updateInvoiceAction } from "@/modules/invoices/actions";
import { DEFAULT_TERMS_DAYS, LINES_MAX, dayAfter } from "@/modules/invoices/service";
import type { InvoiceDetail, InvoiceSources } from "@/modules/invoices/types";

const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-[50px] w-full rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";
const FIX_TOAST = "invoice-form-errors";

type Source = "quote" | "contract" | "manual";
type Line = { key: number; description: string; quantity: string; unitPrice: string };

export function InvoiceForm({
  invoice,
  sources,
  onSaved,
  onCancel,
}: {
  /** The draft being changed; absent for a new one. */
  invoice?: InvoiceDetail;
  sources: InvoiceSources;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const form = useRef<HTMLFormElement>(null);
  const nextKey = useRef(1);
  const [source, setSource] = useState<Source>(
    sources.quotes.length ? "quote" : sources.contracts.length ? "contract" : "manual",
  );
  const [lines, setLines] = useState<Line[]>(
    invoice
      ? invoice.lines.map((l, i) => ({
          key: -i - 1,
          description: l.description,
          quantity: String(l.quantity),
          unitPrice: String(fmt.major(l.unitPrice)),
        }))
      : [{ key: 0, description: "", quantity: "1", unitPrice: "" }],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const byHand = !!invoice || source === "manual";

  const options: [Source, string, boolean][] = [
    ["quote", "From a quote", sources.quotes.length > 0],
    ["contract", `From a ${w("contract", { lower: true })}`, sources.contracts.length > 0],
    ["manual", "By hand", true],
  ];
  const setLine = (key: number, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    const typed = lines
      .filter((l) => l.description.trim() || l.unitPrice.trim())
      .map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice }));
    const common = {
      dueDate: data.dueDate,
      taxRate: data.taxRate || "0",
      notes: data.notes || null,
    };
    start(async () => {
      const res = await (
        invoice
          ? updateInvoiceAction(invoice.id, { ...common, lines: typed })
          : createInvoiceAction({
              ...common,
              ...(source === "quote" ? { quoteId: data.quoteId || null } : {}),
              ...(source === "contract" ? { contractId: data.contractId || null } : {}),
              ...(source === "manual" ? { accountId: data.accountId || null, lines: typed } : {}),
            })
      ).catch(() => null);
      if (res?.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(invoice ? "Changes saved" : "Invoice drafted");
        onSaved(res.data);
        return;
      }
      const fields = res?.error.fields;
      setErrors(fields ?? {});
      if (fields) {
        notify.error(res?.error.message ?? "Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res?.error.message ?? "The invoice wasn't saved. Try again.");
      }
    });
  }

  // A line's own errors come back as "lines.0.description"; show the first per line.
  const lineError = (i: number) =>
    errors[`lines.${i}.description`] ??
    errors[`lines.${i}.quantity`] ??
    errors[`lines.${i}.unitPrice`];
  const cell =
    "bg-soft focus:border-ink focus:bg-card h-11 min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none";

  return (
    <form
      ref={form}
      aria-label={invoice ? `Edit invoice ${invoice.number}` : "New invoice"}
      onSubmit={submit}
      noValidate
      className="flex flex-1 flex-col gap-1"
    >
      {!invoice && (
        <div
          role="radiogroup"
          aria-label="What it is raised from"
          className="bg-soft flex rounded-full p-1"
        >
          {options.map(([value, label, enabled]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={source === value}
              disabled={!enabled}
              title={enabled ? undefined : "Nothing to invoice here yet"}
              onClick={() => {
                setSource(value);
                setErrors({});
              }}
              className={cn(
                "h-10 flex-1 rounded-full px-2 text-[13px] font-semibold transition-colors disabled:opacity-40",
                source === value ? "bg-ink text-shell" : "enabled:hover:bg-line",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {invoice && <p className="text-mute text-sm">{`For ${invoice.account.name}.`}</p>}
      {!invoice && source === "quote" && (
        <label className="flex flex-col gap-1.5 pt-3">
          <span className={cn("text-[13px] font-semibold", errors.quoteId && "text-danger")}>
            Accepted quote
          </span>
          <select name="quoteId" className={cn(SELECT_CLASS, errors.quoteId && "border-danger")}>
            {sources.quotes.map((q) => (
              <option key={q.id} value={q.id}>
                {`${q.label} · ${q.account} · ${fmt.money(q.total)}`}
              </option>
            ))}
          </select>
          {errors.quoteId && <span className="text-danger pl-1 text-xs">{errors.quoteId}</span>}
        </label>
      )}
      {!invoice && source === "contract" && (
        <label className="flex flex-col gap-1.5 pt-3">
          <span className={cn("text-[13px] font-semibold", errors.contractId && "text-danger")}>
            {`Signed ${w("contract", { lower: true })}`}
          </span>
          <select
            name="contractId"
            className={cn(SELECT_CLASS, errors.contractId && "border-danger")}
          >
            {sources.contracts.map((c) => (
              <option key={c.id} value={c.id}>
                {`${c.label} · ${c.account} · ${fmt.money(c.total)}`}
              </option>
            ))}
          </select>
          {errors.contractId && (
            <span className="text-danger pl-1 text-xs">{errors.contractId}</span>
          )}
        </label>
      )}
      {!invoice && source === "manual" && (
        <LinkPicker
          link="account"
          name="accountId"
          label={`Who it is for (${w("account", { lower: true })})`}
          noun={w("account", { lower: true })}
          initial={null}
          error={errors.accountId}
          required
        />
      )}
      {!invoice && source !== "manual" && (
        <p className="text-mute px-1 pt-1 text-xs">
          Its lines are copied onto the invoice. You can change them while it is a draft.
        </p>
      )}
      {byHand && (
        <fieldset className="flex flex-col gap-2 pt-3">
          <legend className={cn("text-[13px] font-semibold", errors.lines && "text-danger")}>
            Lines
          </legend>
          {lines.map((l, i) => (
            <div key={l.key} className="flex flex-col gap-1">
              <div className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_72px_120px_auto]">
                <input
                  aria-label={`Line ${i + 1} description`}
                  name={`lines.${i}.description`}
                  placeholder="What is billed"
                  value={l.description}
                  maxLength={200}
                  onChange={(e) => setLine(l.key, { description: e.target.value })}
                  className={cn(cell, "col-span-2 sm:col-span-1")}
                />
                <input
                  aria-label={`Line ${i + 1} quantity`}
                  name={`lines.${i}.quantity`}
                  inputMode="numeric"
                  placeholder="Qty"
                  value={l.quantity}
                  onChange={(e) => setLine(l.key, { quantity: e.target.value })}
                  className={cn(cell, "hidden text-right sm:block")}
                />
                <input
                  aria-label={`Line ${i + 1} unit price (${fmt.symbol})`}
                  name={`lines.${i}.unitPrice`}
                  inputMode="decimal"
                  placeholder={`Price (${fmt.symbol})`}
                  value={l.unitPrice}
                  onChange={(e) => setLine(l.key, { unitPrice: e.target.value })}
                  className={cn(cell, "text-right")}
                />
                <button
                  type="button"
                  aria-label={`Remove line ${i + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
                  className="hover:bg-soft grid size-11 place-items-center rounded-full disabled:opacity-30"
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              </div>
              {lineError(i) && <span className="text-danger pl-1 text-xs">{lineError(i)}</span>}
            </div>
          ))}
          {errors.lines && <span className="text-danger pl-1 text-xs">{errors.lines}</span>}
          {lines.length < LINES_MAX && (
            <AppButton
              variant="tertiary"
              size="sm"
              icon={Plus}
              className="self-start"
              onClick={() =>
                setLines((all) => [
                  ...all,
                  { key: nextKey.current++, description: "", quantity: "1", unitPrice: "" },
                ])
              }
            >
              Add a line
            </AppButton>
          )}
        </fieldset>
      )}
      <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">
        <PillField
          name="dueDate"
          type="date"
          label="Due date"
          defaultValue={
            invoice
              ? new Date(invoice.dueDate).toISOString().slice(0, 10)
              : dayAfter(new Date(), DEFAULT_TERMS_DAYS)
          }
          error={errors.dueDate}
        />
        <PillField
          name="taxRate"
          label="Tax rate (%)"
          inputMode="decimal"
          defaultValue={invoice ? String(invoice.taxRateBps / 100) : "0"}
          error={errors.taxRate}
          help="16 for VAT, 0 for none."
        />
      </div>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.notes && "text-danger")}>
          Notes on the invoice (optional)
        </span>
        <textarea
          name="notes"
          rows={3}
          maxLength={1000}
          defaultValue={invoice?.notes ?? ""}
          placeholder="How to pay, a reference, or thanks."
          className="bg-soft focus:border-ink focus:bg-card rounded-3xl border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none"
        />
        {errors.notes && <span className="text-danger pl-1 text-xs">{errors.notes}</span>}
      </label>
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {invoice ? "Save changes" : "Create draft"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
