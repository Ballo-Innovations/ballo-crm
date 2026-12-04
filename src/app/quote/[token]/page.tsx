import type { Metadata } from "next";
import { CheckCircle2, Download, Link2Off, XCircle } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import { formatDate } from "@/lib/dates";
import { formatZMW } from "@/lib/money";
import { openPublicQuote } from "@/modules/quotes/mutations";

import { DecideForm } from "./decide-form";

export const metadata: Metadata = { title: "Quote", robots: { index: false } };
export const dynamic = "force-dynamic";

/** The buyer's page for a quote (E15-04): no session; the token in the link is the key. */
export default async function QuotePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await openPublicQuote(token);

  if (view.state === "unavailable") {
    return (
      <Shell seller={null}>
        <Notice icon={<Link2Off className="size-6" />} title="This quote isn't available">
          The link may be incomplete, the quote may have expired, or a newer version may have
          replaced it. Ask the person who sent it for a new link.
        </Notice>
      </Shell>
    );
  }

  return (
    <Shell seller={view.sellerName}>
      <section className="bg-card rounded-card flex flex-col gap-4 p-5 md:p-[26px]">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] leading-tight font-semibold">Quote {view.label}</h1>
            <p className="text-mute text-[13px]">
              For {view.accountName} · Issued {formatDate(view.issuedAt)} · Valid until{" "}
              {formatDate(view.validUntil)}
            </p>
          </div>
          <span className="text-[22px] font-bold tabular-nums" data-quote-total>
            {formatZMW(view.total)}
          </span>
        </div>

        <ul className="flex flex-col" aria-label="Quote lines">
          {view.lines.map((l) => (
            <li
              key={l.id}
              className="border-line flex items-start justify-between gap-3 border-b py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{l.description}</p>
                <p className="text-mute text-xs">
                  {l.quantity} {l.quantity === 1 ? "unit" : "units"} · {l.termMonths} months
                </p>
                {[
                  ...l.applied.map((r) => `${r.label}: -${formatZMW(r.amount)}`),
                  l.manualDiscount ? `Discount: -${formatZMW(l.manualDiscount)}` : "",
                  l.setupFee ? `One-off setup: ${formatZMW(l.setupFee)}` : "",
                ]
                  .filter(Boolean)
                  .map((t) => (
                    <p key={t} className="text-mute text-xs">
                      {t}
                    </p>
                  ))}
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums">
                {formatZMW(l.total)}
              </span>
            </li>
          ))}
        </ul>

        <dl className="bg-soft ml-auto flex w-full max-w-[320px] flex-col gap-1 rounded-[20px] p-4 text-sm">
          <Row label="List price" value={formatZMW(view.listTotal)} />
          {view.discountTotal > 0 && (
            <Row label="Discounts" value={`-${formatZMW(view.discountTotal)}`} />
          )}
          {view.setupTotal > 0 && <Row label="One-off setup" value={formatZMW(view.setupTotal)} />}
          <div className="border-ink mt-1 flex justify-between border-t pt-2 font-semibold">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatZMW(view.total)}</dd>
          </div>
        </dl>

        {view.notes && (
          <div>
            <h2 className="text-[15px] font-semibold">Notes</h2>
            <p className="text-mute text-sm whitespace-pre-line">{view.notes}</p>
          </div>
        )}

        <a
          href={`/quote/${token}/pdf`}
          className="text-ink inline-flex items-center gap-1.5 self-start text-sm font-semibold underline-offset-4 hover:underline"
        >
          <Download className="size-4" aria-hidden />
          Download PDF
        </a>
      </section>

      {view.state === "open" ? (
        <section className="bg-card rounded-card p-5 md:p-[26px]">
          <DecideForm token={token} sellerName={view.sellerName} />
        </section>
      ) : view.state === "accepted" ? (
        <Notice icon={<CheckCircle2 className="size-6" />} title="You accepted this quote">
          {view.decidedByName} accepted it
          {view.decidedAt ? ` on ${formatDate(view.decidedAt)}` : ""}. {view.sellerName} will send
          the contract next.
        </Notice>
      ) : (
        <Notice icon={<XCircle className="size-6" />} title="You declined this quote">
          {view.decidedByName} declined it
          {view.decidedAt ? ` on ${formatDate(view.decidedAt)}` : ""}. Thank you for letting us
          know.
        </Notice>
      )}
    </Shell>
  );
}

function Shell({ seller, children }: { seller: string | null; children: React.ReactNode }) {
  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[760px] flex-col gap-5">
        <div className="flex items-center gap-2.5 text-lg font-bold">
          <CompassMark className="size-7" />
          <span>{seller ? `${seller} · Quote` : "Quote"}</span>
        </div>
        {children}
      </div>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-mute">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Notice({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      role="status"
      className="bg-card rounded-card flex flex-col items-center gap-3 px-6 py-12 text-center"
    >
      <span className="bg-soft grid size-14 place-items-center rounded-full">{icon}</span>
      <h1 className="text-[22px] font-semibold">{title}</h1>
      <p className="text-mute max-w-[440px] text-sm leading-normal">{children}</p>
    </section>
  );
}
