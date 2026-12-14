import type { Metadata } from "next";
import { Download, Link2Off, PenLine } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import { Pill } from "@/components/shared/pills";
import { formatFor } from "@/lib/format";
import { INVOICE_STATE_LABEL } from "@/modules/invoices/service";
import { FREQUENCY_SUFFIX } from "@/modules/payments/service";
import { openPortal } from "@/modules/portal/mutations";

import { DetailsForm } from "./details-form";

export const metadata: Metadata = { title: "Your account", robots: { index: false } };
export const dynamic = "force-dynamic";

const CONTRACT_LABEL: Record<string, string> = {
  SENT: "Waiting for signature",
  PARTIALLY_SIGNED: "Waiting for signature",
  SIGNED: "Signed",
  ACTIVE: "Active",
};

/** A customer's own page (E21-17): no session; the token in the link is the key. */
export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await openPortal(token);

  if (view.state === "unavailable") {
    return (
      <Shell name={null}>
        <section className="bg-card rounded-card flex flex-col items-center gap-2 px-5 py-12 text-center">
          <span className="bg-soft grid size-12 place-items-center rounded-full">
            <Link2Off aria-hidden className="size-6" />
          </span>
          <h1 className="text-lg font-semibold">This link isn&apos;t available</h1>
          <p className="text-mute max-w-[400px] text-sm leading-normal">
            It may be incomplete, it may have expired, or it may have been withdrawn. Ask the person
            who sent it for a new link.
          </p>
        </section>
      </Shell>
    );
  }

  const fmt = formatFor({ currency: view.currency, timeZone: view.timeZone });
  const day = (d: Date) => fmt.day(d, { year: true });
  const owing = view.invoices
    .filter((i) => i.state !== "PAID")
    .reduce((s, i) => s + (i.total - i.amountPaid), 0);

  return (
    <Shell name={view.organisationName}>
      <section className="bg-card rounded-card flex flex-col gap-1 p-5 md:p-[26px]">
        <h1 className="text-[22px] leading-tight font-semibold">{`Hello, ${view.greeting}`}</h1>
        <p className="text-mute text-sm">
          {`This is what ${view.organisationName} holds for ${view.accountName}. The link works until ${day(view.expiresAt)}.`}
        </p>
      </section>

      <Card title="Invoices" count={view.invoices.length}>
        {view.invoices.length === 0 ? (
          <Empty>No invoices have been sent to you.</Empty>
        ) : (
          <>
            {owing > 0 && (
              <p className="text-sm">
                <span className="text-mute">Still owing: </span>
                <span className="font-semibold tabular-nums">{fmt.money(owing)}</span>
              </p>
            )}
            <ul className="flex flex-col" aria-label="Invoices">
              {view.invoices.map((i) => (
                <li
                  key={i.id}
                  className="border-line flex flex-wrap items-center justify-between gap-3 border-b py-3 last:border-b-0"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{i.number}</p>
                    <p className="text-mute text-xs">{`Issued ${day(i.issueDate)} · Due ${day(i.dueDate)}`}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold tabular-nums">{fmt.money(i.total)}</span>
                    <Pill strong={i.state === "PAID" || i.state === "OVERDUE"}>
                      {INVOICE_STATE_LABEL[i.state]}
                    </Pill>
                    <a
                      href={`/portal/${token}/invoice/${i.id}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Download invoice ${i.number} as a PDF`}
                      className="bg-soft hover:bg-line inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold"
                    >
                      <Download aria-hidden className="size-4" />
                      PDF
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {view.pledges.length > 0 && (
        <Card title="What you have agreed to pay" count={view.pledges.length}>
          <ul className="flex flex-col" aria-label="Recurring payments">
            {view.pledges.map((p) => (
              <li
                key={p.id}
                className="border-line flex flex-wrap items-baseline justify-between gap-3 border-b py-3 last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{p.purpose}</p>
                  <p className="text-mute text-xs">
                    {p.nextDueAt ? `Next due ${day(p.nextDueAt)}` : "Nothing more due"}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums">
                  {fmt.money(p.amount)}
                  <span className="text-mute font-normal">{` ${FREQUENCY_SUFFIX[p.frequency]}`}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Payments received" count={view.payments.length}>
        {view.payments.length === 0 ? (
          <Empty>No payments have been recorded yet.</Empty>
        ) : (
          <ul className="flex flex-col" aria-label="Payments received">
            {view.payments.map((p) => (
              <li
                key={p.id}
                className="border-line flex flex-wrap items-baseline justify-between gap-3 border-b py-3 last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{p.purpose}</p>
                  <p className="text-mute text-xs">
                    {day(p.date)}
                    {p.receiptNumber && ` · Receipt ${p.receiptNumber}`}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums">{fmt.money(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {view.contracts.length > 0 && (
        <Card title="Contracts" count={view.contracts.length}>
          <ul className="flex flex-col" aria-label="Contracts">
            {view.contracts.map((c) => (
              <li
                key={c.id}
                className="border-line flex flex-wrap items-center justify-between gap-3 border-b py-3 last:border-b-0"
              >
                <p className="min-w-0 text-sm font-semibold">{c.title}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill>{CONTRACT_LABEL[c.status] ?? c.status}</Pill>
                  {c.signPath && (
                    <a
                      href={c.signPath}
                      className="bg-ink text-shell inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold hover:opacity-90"
                    >
                      <PenLine aria-hidden className="size-4" />
                      Read and sign
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {view.contact && (
        <Card title="Your details">
          <p className="text-mute text-sm">
            {`Correct anything that is out of date. ${view.organisationName} sees the change at once.`}
          </p>
          <DetailsForm token={token} contact={view.contact} />
        </Card>
      )}

      <p className="text-mute px-1 text-center text-xs">
        {`Something missing or wrong? Reply to the person at ${view.organisationName} who sent you this link.`}
      </p>
    </Shell>
  );
}

function Shell({ name, children }: { name: string | null; children: React.ReactNode }) {
  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[760px] flex-col gap-4">
        <div className="flex items-center gap-2.5 text-lg font-bold">
          <CompassMark className="size-7" />
          <span>{name ?? "Your account"}</span>
        </div>
        {children}
      </div>
    </main>
  );
}

function Card({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card rounded-card flex flex-col gap-3 p-5 md:p-[26px]">
      <h2 className="text-base font-semibold">
        {title}
        {count !== undefined && count > 0 && (
          <span className="text-mute font-normal">{` (${count})`}</span>
        )}
      </h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-mute bg-soft rounded-2xl px-4 py-5 text-center text-sm">{children}</p>;
}
