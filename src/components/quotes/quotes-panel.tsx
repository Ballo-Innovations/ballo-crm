"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Copy, FileSignature, FileText, MessageSquareText, Plus, Send, Trash2 } from "lucide-react";

import { FORM_VIEW, InputViews, SayView, useAssistFill } from "@/components/assist/input-views";
import { quoteDiscountAmount } from "@/modules/assist/service";
import type { QuoteLineFill } from "@/modules/assist/types";

import { notify } from "@/components/feedback/notify";
import { ObjectionPicker } from "@/components/playbook/deal-playbook";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { GhostRows } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { toMinorUnits } from "@/lib/money";
import { cn } from "@/lib/utils";
import { priceQuote, type PricedProduct } from "@/modules/pricing/service";
import {
  createQuoteAction,
  decideQuoteApprovalAction,
  deleteQuoteAction,
  requestQuoteApprovalAction,
  getQuotePanelAction,
  reviseQuoteAction,
  sendQuoteAction,
  updateQuoteAction,
} from "@/modules/quotes/actions";
import {
  QUOTE_STATUS_LABEL,
  canSend,
  needsApproval,
  percentLabel,
  defaultValidUntil,
  isEditable,
  quoteMessage,
  type QuoteChannel,
} from "@/modules/quotes/service";
import type { QuotePanelData, QuoteView } from "@/modules/quotes/types";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: QuotePanelData };
type Mode =
  null | { kind: "new" } | { kind: "edit"; quote: QuoteView } | { kind: "send"; quote: QuoteView };

/**
 * A deal's quotes (E15-04), in its drawer: build from the catalogue with live pricing, send by
 * email, SMS or link, follow it to accepted, make a new version, and turn an accepted quote into
 * a contract. Loads by itself so the drawer only has to place it.
 */
export function QuotesPanel({ dealId }: { dealId: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [mode, setMode] = useState<Mode>(null);
  const [deleting, setDeleting] = useState<QuoteView | null>(null);
  const [link, setLink] = useState<{ quoteId: string; url: string } | null>(null);
  const [busy, startBusy] = useTransition();
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getQuotePanelAction(dealId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [dealId]);

  useEffect(() => {
    setState({ status: "loading" });
    setMode(null);
    setLink(null);
    void load();
  }, [load]);

  function changed() {
    void load();
    router.refresh();
  }

  function revise(q: QuoteView) {
    startBusy(async () => {
      const res = await reviseQuoteAction(q.id);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(`Version ${res.data.version} started as a draft`);
      changed();
    });
  }

  function remove(q: QuoteView) {
    startBusy(async () => {
      const res = await deleteQuoteAction(q.id);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Draft deleted");
      setDeleting(null);
      changed();
    });
  }

  return (
    <section aria-labelledby="quotes-h" className="flex flex-col gap-2" data-quotes-panel>
      <div className="flex items-center justify-between gap-2">
        <h3 id="quotes-h" className="scroll-mt-4 text-[15px] font-semibold">
          Quotes
        </h3>
        {state.status === "ready" && state.data.canEdit && !mode && (
          <AppButton
            variant="tertiary"
            size="sm"
            icon={Plus}
            onClick={() => setMode({ kind: "new" })}
          >
            New quote
          </AppButton>
        )}
      </div>

      {state.status === "loading" && <GhostRows count={2} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Quotes didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}

      {state.status === "ready" && (mode?.kind === "new" || mode?.kind === "edit") && (
        <QuoteBuilder
          dealId={dealId}
          products={state.data.products}
          quote={mode.kind === "edit" ? mode.quote : null}
          onDone={(saved) => {
            setMode(null);
            if (saved) changed();
          }}
        />
      )}

      {state.status === "ready" && mode?.kind === "send" && (
        <SendComposer
          dealId={dealId}
          quote={mode.quote}
          data={state.data}
          onDone={(url) => {
            setMode(null);
            if (url) {
              setLink({ quoteId: mode.quote.id, url });
              changed();
            }
          }}
        />
      )}

      {state.status === "ready" &&
        (state.data.quotes.length ? (
          <ul className="flex flex-col gap-2">
            {state.data.quotes.map((q) => (
              <QuoteRow
                key={q.id}
                quote={q}
                data={state.data}
                dealId={dealId}
                busy={busy}
                link={link?.quoteId === q.id ? link.url : null}
                onEdit={() => setMode({ kind: "edit", quote: q })}
                onSend={() => setMode({ kind: "send", quote: q })}
                onRevise={() => revise(q)}
                onDelete={() => setDeleting(q)}
                onChanged={changed}
              />
            ))}
          </ul>
        ) : (
          !mode && (
            <p className="text-mute text-sm">
              No quotes yet.
              {state.data.canEdit && " Build one from the catalogue and send it to the buyer."}
            </p>
          )
        ))}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? `Delete draft ${deleting.label}?` : ""}
        description="The draft and its lines are removed. Quotes that were sent stay on record."
        actionLabel="Delete draft"
        busyLabel="Deleting…"
        destructive
        busy={busy}
        onConfirm={() => {
          if (deleting) remove(deleting);
        }}
      />
    </section>
  );
}

function QuoteRow({
  quote: q,
  data,
  dealId,
  busy,
  link,
  onEdit,
  onSend,
  onRevise,
  onDelete,
  onChanged,
}: {
  quote: QuoteView;
  data: QuotePanelData;
  dealId: string;
  busy: boolean;
  link: string | null;
  onEdit: () => void;
  onSend: () => void;
  onRevise: () => void;
  onDelete: () => void;
  onChanged: () => void;
}) {
  const fmt = useFormat();
  const [open, setOpen] = useState(isEditable(q.status) || !!link);
  const hasDraft = data.quotes.some((x) => x.number === q.number && isEditable(x.status));
  const overLimit = needsApproval(q.discountBps, data.me.limitBps);
  const edit = data.canEdit && !q.superseded;
  return (
    <li className="bg-soft flex flex-col gap-2 rounded-2xl px-3 py-2.5" data-quote={q.label}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold">Quote {q.label}</span>
          <span className="text-mute block text-xs">
            {q.lines.length} {q.lines.length === 1 ? "line" : "lines"} · valid until{" "}
            {fmt.day(q.validUntil)}
            {q.superseded && " · replaced by a newer version"}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="text-sm font-semibold tabular-nums">{fmt.money(q.total)}</span>
          <span data-quote-status={q.status}>
            <Pill strong={q.status === "ACCEPTED"}>{QUOTE_STATUS_LABEL[q.status]}</Pill>
          </span>
        </span>
      </button>

      {open && (
        <div className="flex flex-col gap-2">
          <LinesSummary quote={q} />
          {q.status === "DECLINED" && q.declineReason && (
            <p className="text-sm">
              <span className="font-semibold">{q.decidedByName} declined:</span> {q.declineReason}
            </p>
          )}
          {q.status === "ACCEPTED" && (
            <p className="text-sm">
              <span className="font-semibold">Accepted by {q.decidedByName}</span>
              {q.decidedAt && ` on ${fmt.date(q.decidedAt)}`}. The deal now carries the quote&apos;s
              value and products.
            </p>
          )}
          {q.accountingRef && (
            <p className="text-mute text-xs">Invoice draft in accounting: {q.accountingRef}</p>
          )}
          {q.viewedAt && q.status !== "ACCEPTED" && q.status !== "DECLINED" && (
            <p className="text-mute text-xs">Opened by the buyer {fmt.date(q.viewedAt)}</p>
          )}
          {link && <LinkBox url={link} />}
          <ApprovalBox
            quote={q}
            me={data.me}
            canAsk={edit && q.status === "DRAFT" && overLimit}
            onChanged={onChanged}
          />
          <div className="flex flex-wrap gap-2">
            {edit && isEditable(q.status) && (
              <>
                {q.status !== "PENDING_APPROVAL" && !(q.status === "DRAFT" && overLimit) && (
                  <AppButton
                    size="sm"
                    variant="primary"
                    icon={Send}
                    onClick={onSend}
                    disabled={busy}
                  >
                    Send quote
                  </AppButton>
                )}
                <AppButton size="sm" variant="secondary" onClick={onEdit} disabled={busy}>
                  Edit
                </AppButton>
              </>
            )}
            {edit && !isEditable(q.status) && canSend(q.status) && (
              <AppButton size="sm" variant="secondary" icon={Send} onClick={onSend} disabled={busy}>
                Send again
              </AppButton>
            )}
            {edit && !isEditable(q.status) && q.status !== "ACCEPTED" && !hasDraft && (
              <AppButton size="sm" variant="secondary" onClick={onRevise} disabled={busy}>
                New version
              </AppButton>
            )}
            {q.status === "ACCEPTED" && data.canContract && (
              <Link
                href={`/contracts?open=new&account=${data.accountId}&opportunity=${dealId}`}
                className="bg-signal text-signal-fg inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold hover:opacity-90"
              >
                <FileSignature className="size-4" aria-hidden />
                Generate contract
              </Link>
            )}
            <a
              href={`/quotes/${q.id}/pdf`}
              target="_blank"
              rel="noreferrer"
              className="hover:bg-line inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold"
            >
              <FileText className="size-4" aria-hidden />
              PDF
            </a>
            {edit && isEditable(q.status) && (
              <AppButton size="sm" variant="ghost" icon={Trash2} onClick={onDelete} disabled={busy}>
                Delete
              </AppButton>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * E15-05: the discount and its approval. A rep over their limit asks with a reason; another
 * manager or admin approves or rejects with a comment; everyone sees who decided.
 */
function ApprovalBox({
  quote: q,
  me,
  canAsk,
  onChanged,
}: {
  quote: QuoteView;
  me: QuotePanelData["me"];
  canAsk: boolean;
  onChanged: () => void;
}) {
  const [form, setForm] = useState<null | "ask" | "reject">(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, start] = useTransition();
  const a = q.approval;
  const pending = q.status === "PENDING_APPROVAL" && a?.status === "PENDING";
  const canDecide = pending && me.canApprove && a.requestedById !== me.id;

  if (!q.discountBps && !a) return null;

  function act(
    work: () => Promise<{
      ok: boolean;
      error?: { message: string; fields?: Record<string, string> };
    }>,
    done: string,
  ) {
    setError(undefined);
    start(async () => {
      const res = await work();
      if (!res.ok) {
        const message = res.error?.message ?? "That didn't work. Try again.";
        setError(Object.values(res.error?.fields ?? {})[0] ?? message);
        return void notify.error(message);
      }
      notify.success(done);
      setForm(null);
      setText("");
      onChanged();
    });
  }

  return (
    <div className="bg-card flex flex-col gap-1.5 rounded-xl px-3 py-2 text-sm" data-approval>
      {q.discountBps > 0 && (
        <p>
          <span className="font-semibold">Discount {percentLabel(q.discountBps)}</span>
          <span className="text-mute">
            {" "}
            · your limit {percentLabel(me.limitBps)}
            {canAsk && ", so a manager approves it before it goes out"}
          </span>
        </p>
      )}
      {a && a.status === "PENDING" && (
        <p>
          <span className="font-semibold">Waiting for approval</span>
          <span className="text-mute"> · {a.requestedBy} asked: </span>
          {a.reason}
        </p>
      )}
      {a && a.status === "APPROVED" && (
        <p>
          <span className="font-semibold">
            {percentLabel(a.discountBps)} approved by {a.decidedBy}
          </span>
          {a.comment && <span className="text-mute">: {a.comment}</span>}
        </p>
      )}
      {a && a.status === "REJECTED" && q.status === "DRAFT" && (
        <p>
          <span className="font-semibold">
            {a.decidedBy ? `Rejected by ${a.decidedBy}` : "Request withdrawn"}
          </span>
          {a.comment && <span className="text-mute">: {a.comment}</span>}
        </p>
      )}

      {form ? (
        <form
          className="flex flex-col gap-1.5"
          aria-label={form === "ask" ? "Ask for approval" : "Reject the discount"}
          onSubmit={(e) => {
            e.preventDefault();
            if (form === "ask") {
              act(() => requestQuoteApprovalAction(q.id, { reason: text }), "Sent for approval");
            } else {
              act(
                () => decideQuoteApprovalAction(q.id, { decision: "REJECT", comment: text }),
                "Discount rejected; the rep has been told",
              );
            }
          }}
          noValidate
        >
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
            <span className={cn("pl-2", error && "text-danger")}>
              {form === "ask" ? "Why is this discount needed?" : "Why not?"}
            </span>
            <textarea
              rows={2}
              maxLength={1000}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setError(undefined);
              }}
              aria-invalid={error ? true : undefined}
              className={cn(FIELD, "resize-y py-2 leading-relaxed", error && "border-danger")}
            />
            {error && <span className="text-danger pl-2 text-xs font-normal">{error}</span>}
          </label>
          <div className="flex justify-end gap-2">
            <AppButton size="sm" variant="tertiary" onClick={() => setForm(null)} disabled={busy}>
              Cancel
            </AppButton>
            <AppButton
              size="sm"
              type="submit"
              variant={form === "ask" ? "primary" : "destructive"}
              loading={busy}
            >
              {form === "ask" ? "Send for approval" : "Reject"}
            </AppButton>
          </div>
        </form>
      ) : (
        (canAsk || canDecide) && (
          <div className="flex flex-wrap gap-2">
            {canAsk && (
              <AppButton size="sm" variant="primary" onClick={() => setForm("ask")}>
                Ask for approval
              </AppButton>
            )}
            {canDecide && (
              <>
                <AppButton
                  size="sm"
                  variant="primary"
                  loading={busy}
                  onClick={() =>
                    act(
                      () => decideQuoteApprovalAction(q.id, { decision: "APPROVE" }),
                      "Discount approved; the rep has been told",
                    )
                  }
                >
                  Approve
                </AppButton>
                <AppButton
                  size="sm"
                  variant="destructive"
                  onClick={() => setForm("reject")}
                  disabled={busy}
                >
                  Reject
                </AppButton>
              </>
            )}
          </div>
        )
      )}
    </div>
  );
}

function LinesSummary({ quote: q }: { quote: QuoteView }) {
  const fmt = useFormat();
  return (
    <div className="bg-card flex flex-col gap-1 rounded-xl px-3 py-2 text-sm">
      {q.lines.map((l) => (
        <div key={l.id} className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block">
              {l.quantity} x {l.description}
            </span>
            <span className="text-mute block text-xs">
              {[
                `${l.termMonths} months`,
                ...l.applied.map((r) => r.label),
                l.manualDiscount ? `${fmt.money(l.manualDiscount)} off by hand` : "",
                l.setupFee ? `${fmt.money(l.setupFee)} setup` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="shrink-0 tabular-nums">{fmt.money(l.total)}</span>
        </div>
      ))}
      <div className="border-line mt-1 flex justify-between border-t pt-1 font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{fmt.money(q.total)}</span>
      </div>
      {q.notes && <p className="text-mute text-xs whitespace-pre-line">{q.notes}</p>}
    </div>
  );
}

function LinkBox({ url }: { url: string }) {
  return (
    <div className="bg-card flex items-center gap-2 rounded-xl px-3 py-2">
      <span className="min-w-0 flex-1 truncate text-xs" data-quote-link>
        {url}
      </span>
      <AppButton
        size="sm"
        variant="tertiary"
        icon={Copy}
        onClick={() =>
          void navigator.clipboard
            .writeText(url)
            .then(() => notify.success("Link copied"))
            .catch(() => notify.error("Couldn't copy; select the link and copy it."))
        }
      >
        Copy link
      </AppButton>
    </div>
  );
}

type LineDraft = { productCode: string; quantity: string; termMonths: string; discount: string };

const blankLine = (code = ""): LineDraft => ({
  productCode: code,
  quantity: "1",
  termMonths: "12",
  discount: "",
});

const whole = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : NaN);

function QuoteBuilder({
  dealId,
  products,
  quote,
  onDone,
}: {
  dealId: string;
  products: PricedProduct[];
  quote: QuoteView | null;
  onDone: (saved: boolean) => void;
}) {
  const fmt = useFormat();
  const [lines, setLines] = useState<LineDraft[]>(
    quote
      ? quote.lines.map((l) => ({
          productCode: l.productCode,
          quantity: String(l.quantity),
          termMonths: String(l.termMonths),
          discount: l.manualDiscount ? String(fmt.major(l.manualDiscount)) : "",
        }))
      : [blankLine()],
  );
  const [validUntil, setValidUntil] = useState(
    quote ? quote.validUntil.slice(0, 10) : defaultValidUntil(new Date()),
  );
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const [view, setView] = useState<string>(quote ? FORM_VIEW : "say");
  const ai = useAssistFill("quote", (values) => {
    let filled: QuoteLineFill[] = [];
    try {
      filled = values.lines ? (JSON.parse(values.lines) as QuoteLineFill[]) : [];
    } catch {
      filled = [];
    }
    const known = filled.filter((l) => products.some((p) => p.code === l.productCode));
    if (known.length) {
      setLines(
        known.map((l) => {
          let discount = "";
          const pct = Number(l.discountPct);
          if (pct > 0) {
            try {
              const priced = priceQuote(products, [
                {
                  productCode: l.productCode,
                  quantity: Number(l.quantity),
                  termMonths: Number(l.termMonths),
                  manualDiscount: 0,
                },
              ]).lines[0]!;
              discount = quoteDiscountAmount(
                priced.listTotal - priced.ruleDiscount,
                pct,
                fmt.currency,
              );
            } catch {
              discount = "";
            }
          }
          return {
            productCode: l.productCode,
            quantity: l.quantity,
            termMonths: l.termMonths,
            discount,
          };
        }),
      );
    }
    if (values.validUntil) setValidUntil(values.validUntil);
    if (!known.length && !values.validUntil) {
      notify.info(
        "Brutus found no products from the catalogue in that. Name a product, or use the form.",
      );
      return;
    }
    notify.success("Quote built from what you said. Check the lines before you save.");
    setView(FORM_VIEW);
  });

  // Live pricing with the same pure function the server saves with; only complete lines count.
  const preview = useMemo(() => {
    const ready = lines.flatMap((l) => {
      const quantity = whole(l.quantity);
      const termMonths = whole(l.termMonths);
      const discount = l.discount.trim() ? Number(l.discount) : 0;
      if (!l.productCode || !(quantity >= 1) || !(termMonths >= 1) || !(discount >= 0)) return [];
      return [
        {
          productCode: l.productCode,
          quantity,
          termMonths,
          manualDiscount: toMinorUnits(discount, fmt.currency),
        },
      ];
    });
    try {
      return ready.length ? priceQuote(products, ready) : null;
    } catch {
      return null;
    }
  }, [lines, products, fmt.currency]);

  const set = (i: number, patch: Partial<LineDraft>) => {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    setErrors((e) =>
      Object.fromEntries(
        Object.entries(e).filter(([k]) => !k.startsWith(`lines.${i}.`) && k !== "lines"),
      ),
    );
  };

  function save() {
    const input = {
      lines: lines.map((l) => ({
        productCode: l.productCode,
        quantity: l.quantity,
        termMonths: l.termMonths,
        manualDiscount: l.discount.trim() || "0",
      })),
      validUntil,
      notes,
    };
    start(async () => {
      const res = quote
        ? await updateQuoteAction(quote.id, input)
        : await createQuoteAction(dealId, input);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        setView(FORM_VIEW);
        return void notify.error(res.error.message);
      }
      notify.success(quote ? "Quote saved" : "Draft quote saved");
      onDone(true);
    });
  }

  if (!products.length) {
    return (
      <div className="bg-soft rounded-2xl p-3 text-sm">
        <p>The catalogue is empty, so there is nothing to quote yet.</p>
        <AppButton className="mt-2" size="sm" variant="tertiary" onClick={() => onDone(false)}>
          Close
        </AppButton>
      </div>
    );
  }

  return (
    <form
      className="bg-soft flex flex-col gap-1 rounded-2xl p-3"
      aria-label={quote ? `Edit quote ${quote.label}` : "New quote"}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
    >
      <h4 className="text-sm font-semibold">{quote ? `Edit quote ${quote.label}` : "New quote"}</h4>
      <InputViews
        view={view}
        onViewChange={setView}
        views={
          quote
            ? []
            : [
                {
                  key: "say",
                  label: "Say the quote",
                  icon: MessageSquareText,
                  content: (
                    <SayView
                      placeholder="For example: 40 fibre 100, three years, 8% off, valid to end of January"
                      button="Build the quote"
                      pending={ai.pending}
                      onText={(t) => ai.fill(t)}
                    />
                  ),
                },
              ]
        }
        form={
          <div className="flex flex-col gap-1">
            {lines.map((l, i) => {
              const priced = preview?.lines.find(
                (p, k) => p.productCode === l.productCode && k === previewIndex(lines, i),
              );
              return (
                <fieldset
                  key={i}
                  className="bg-card flex flex-col gap-1 rounded-xl p-2.5"
                  data-quote-line={i}
                >
                  <legend className="sr-only">Line {i + 1}</legend>
                  <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
                    <span className={cn("pl-2", errors[`lines.${i}.productCode`] && "text-danger")}>
                      Product (line {i + 1})
                    </span>
                    <select
                      value={l.productCode}
                      onChange={(e) => set(i, { productCode: e.target.value })}
                      aria-invalid={errors[`lines.${i}.productCode`] ? true : undefined}
                      className={cn(
                        FIELD,
                        "h-[50px] rounded-full",
                        errors[`lines.${i}.productCode`] && "border-danger",
                      )}
                    >
                      <option value="">Pick a product</option>
                      {products.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name} · {fmt.money(p.listPrice)} a year
                        </option>
                      ))}
                    </select>
                    {errors[`lines.${i}.productCode`] && (
                      <span className="text-danger pl-2 text-xs font-normal">
                        {errors[`lines.${i}.productCode`]}
                      </span>
                    )}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <PillField
                      label="Quantity"
                      inputMode="numeric"
                      value={l.quantity}
                      error={errors[`lines.${i}.quantity`]}
                      onChange={(e) => set(i, { quantity: e.target.value })}
                    />
                    <PillField
                      label="Months"
                      inputMode="numeric"
                      value={l.termMonths}
                      error={errors[`lines.${i}.termMonths`]}
                      onChange={(e) => set(i, { termMonths: e.target.value })}
                    />
                    <PillField
                      label={`Off, ${fmt.symbol}`}
                      inputMode="decimal"
                      value={l.discount}
                      error={errors[`lines.${i}.manualDiscount`]}
                      onChange={(e) => set(i, { discount: e.target.value })}
                    />
                  </div>
                  {priced && (
                    <div className="text-mute flex flex-wrap items-center justify-between gap-x-3 px-2 text-xs">
                      <span>
                        List {fmt.money(priced.listTotal)}
                        {priced.applied
                          .map((r) => ` · ${r.label} -${fmt.money(r.amount)}`)
                          .join("")}
                        {priced.manualDiscount
                          ? ` · by hand -${fmt.money(priced.manualDiscount)}`
                          : ""}
                        {priced.setupFee ? ` · setup ${fmt.money(priced.setupFee)}` : ""}
                      </span>
                      <span className="text-ink font-semibold tabular-nums" data-line-total>
                        {fmt.money(priced.total)}
                      </span>
                    </div>
                  )}
                  {lines.length > 1 && (
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      className="self-end"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    >
                      Remove line
                    </AppButton>
                  )}
                </fieldset>
              );
            })}
            {errors.lines && <p className="text-danger pl-2 text-xs">{errors.lines}</p>}
            <AppButton
              size="sm"
              variant="tertiary"
              icon={Plus}
              className="self-start"
              disabled={lines.length >= 30}
              onClick={() => setLines((ls) => [...ls, blankLine()])}
            >
              Add line
            </AppButton>
            <PillField
              label="Valid until"
              type="date"
              value={validUntil}
              error={errors.validUntil}
              onChange={(e) => {
                setValidUntil(e.target.value);
                setErrors((er) =>
                  Object.fromEntries(Object.entries(er).filter(([k]) => k !== "validUntil")),
                );
              }}
            />
            <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
              <span className={cn("pl-2", errors.notes && "text-danger")}>
                Notes for the buyer (optional)
              </span>
              <textarea
                rows={3}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={cn(FIELD, "resize-y py-3 leading-relaxed")}
              />
            </label>
          </div>
        }
      />
      <div className="flex items-center justify-between gap-3 pt-2">
        <span className="text-sm">
          Total{" "}
          <strong className="tabular-nums" data-quote-builder-total>
            {preview ? fmt.money(preview.total) : "-"}
          </strong>
        </span>
        <span className="flex gap-2">
          <AppButton size="sm" variant="tertiary" onClick={() => onDone(false)} disabled={busy}>
            Cancel
          </AppButton>
          <AppButton size="sm" variant="primary" type="submit" loading={busy}>
            {quote ? "Save quote" : "Save draft"}
          </AppButton>
        </span>
      </div>
    </form>
  );
}

/** Where line i lands in the preview, which skips incomplete lines. */
function previewIndex(lines: LineDraft[], i: number): number {
  let k = -1;
  for (let j = 0; j <= i; j++) {
    const l = lines[j];
    const ok =
      !!l.productCode &&
      whole(l.quantity) >= 1 &&
      whole(l.termMonths) >= 1 &&
      (!l.discount.trim() || Number(l.discount) >= 0);
    if (ok) k++;
    else if (j === i) return -1;
  }
  return k;
}

const CHANNELS: { key: QuoteChannel; label: string }[] = [
  { key: "EMAIL", label: "Email" },
  { key: "SMS", label: "SMS" },
  { key: "LINK", label: "Copy a link" },
];

function SendComposer({
  dealId,
  quote,
  data,
  onDone,
}: {
  dealId: string;
  quote: QuoteView;
  data: QuotePanelData;
  onDone: (link: string | null) => void;
}) {
  const fmt = useFormat();
  const [channel, setChannel] = useState<QuoteChannel>("EMAIL");
  const reachable = data.contacts.filter((c) =>
    channel === "EMAIL" ? !!c.email : channel === "SMS" ? !!c.phone : true,
  );
  const [contactId, setContactId] = useState(data.contacts.find((c) => c.email)?.id ?? "");
  const contact = data.contacts.find((c) => c.id === contactId);
  const draftFor = (firstName: string) =>
    quoteMessage({
      contactFirstName: firstName,
      sellerName: data.sellerName,
      label: quote.label,
      total: fmt.money(quote.total),
      validUntil: fmt.day(quote.validUntil),
    });
  const [message, setMessage] = useState(() => draftFor(contact?.firstName ?? ""));
  const [subject, setSubject] = useState(`Quote ${quote.label} from ${data.sellerName}`);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  function pickChannel(next: QuoteChannel) {
    setChannel(next);
    setErrors({});
    const still = data.contacts.find(
      (c) => c.id === contactId && (next === "EMAIL" ? c.email : next === "SMS" ? c.phone : true),
    );
    if (!still && next !== "LINK") {
      const first = data.contacts.find((c) => (next === "EMAIL" ? c.email : c.phone));
      setContactId(first?.id ?? "");
      setMessage(draftFor(first?.firstName ?? ""));
    }
  }

  function send() {
    start(async () => {
      const res = await sendQuoteAction(quote.id, { channel, contactId, subject, message });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success(
        channel === "LINK"
          ? "Quote marked as sent. Copy the link below."
          : `Quote sent by ${channel === "EMAIL" ? "email" : "SMS"} to ${contact?.name ?? "the contact"}`,
      );
      onDone(res.data.link);
    });
  }

  return (
    <form
      className="bg-soft flex flex-col gap-1 rounded-2xl p-3"
      aria-label={`Send quote ${quote.label}`}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      noValidate
    >
      <h4 className="text-sm font-semibold">Send quote {quote.label}</h4>
      <div role="radiogroup" aria-label="Send by" className="flex flex-wrap gap-1.5 pt-1">
        {CHANNELS.map((c) => (
          <button
            key={c.key}
            type="button"
            role="radio"
            aria-checked={channel === c.key}
            onClick={() => pickChannel(c.key)}
            className={cn(
              "h-[34px] rounded-full px-3.5 text-[13px] font-semibold",
              channel === c.key ? "bg-ink text-shell" : "bg-card hover:bg-line",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      {channel !== "LINK" ? (
        <>
          <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
            <span className={cn("pl-2", errors.contactId && "text-danger")}>To</span>
            <select
              value={contactId}
              onChange={(e) => {
                setContactId(e.target.value);
                const c = data.contacts.find((x) => x.id === e.target.value);
                setMessage(draftFor(c?.firstName ?? ""));
                setErrors({});
              }}
              aria-invalid={errors.contactId ? true : undefined}
              className={cn(FIELD, "h-[50px] rounded-full", errors.contactId && "border-danger")}
            >
              <option value="">
                {reachable.length
                  ? "Pick a contact"
                  : channel === "EMAIL"
                    ? "No contact has an email address"
                    : "No contact has a phone number"}
              </option>
              {reachable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {channel === "EMAIL" ? c.email : c.phone}
                </option>
              ))}
            </select>
            {errors.contactId && (
              <span className="text-danger pl-2 text-xs font-normal">{errors.contactId}</span>
            )}
          </label>
          {channel === "EMAIL" && (
            <PillField
              label="Subject"
              value={subject}
              maxLength={200}
              onChange={(e) => setSubject(e.target.value)}
            />
          )}
          <div className="pt-3">
            <ObjectionPicker
              dealId={dealId}
              onInsert={(answer) => {
                setMessage((m) =>
                  `${m.trimEnd()}${m.trim() ? "\n\n" : ""}${answer}`.slice(
                    0,
                    channel === "SMS" ? 480 : 2000,
                  ),
                );
                setErrors({});
              }}
            />
          </div>
          <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
            <span className={cn("pl-2", errors.message && "text-danger")}>Message</span>
            <textarea
              rows={channel === "SMS" ? 4 : 6}
              maxLength={channel === "SMS" ? 480 : 2000}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setErrors({});
              }}
              aria-invalid={errors.message ? true : undefined}
              className={cn(
                FIELD,
                "resize-y py-3 leading-relaxed",
                errors.message && "border-danger",
              )}
            />
            <span
              className={cn(
                "pl-2 text-xs font-normal",
                errors.message ? "text-danger" : "text-mute",
              )}
            >
              {errors.message ??
                "{link} becomes the quote's link. Each send makes a new link; the old one stops working."}
            </span>
          </label>
        </>
      ) : (
        <p className="text-mute px-1 pt-2 text-sm">
          The quote is marked as sent and you get a link to paste wherever you are talking to the
          buyer. It is logged on the deal&apos;s timeline.
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <AppButton size="sm" variant="tertiary" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton size="sm" variant="primary" type="submit" icon={Send} loading={busy}>
          {channel === "LINK" ? "Get link" : "Send"}
        </AppButton>
      </div>
    </form>
  );
}
