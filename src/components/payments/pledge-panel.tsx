"use client";

// E21-15: one pledge or recurring payment: what is due, what has been paid, and the actions.

import { useState, useTransition } from "react";
import { Pause, Pencil, Play, Square, Trash2, Wallet } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useIndustry } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { Pill } from "@/components/shared/pills";
import { deletePledgeAction, setPledgeStatusAction } from "@/modules/payments/actions";
import {
  FREQUENCY_SUFFIX,
  PAYMENT_STATUS_LABEL,
  PLEDGE_STATUS_LABEL,
  methodLabel,
  scheduleWords,
} from "@/modules/payments/service";
import type { PledgeDetail } from "@/modules/payments/types";

import { PaymentForm } from "./payment-form";
import { PledgeForm } from "./pledge-form";

const DUE_LABEL = { none: "", upcoming: "Upcoming", due: "Due", overdue: "Overdue" } as const;

export function PledgePanel({
  pledge,
  mobileMoney,
  onChanged,
  onDeleted,
}: {
  pledge: PledgeDetail;
  mobileMoney: boolean;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const fmt = useFormat();
  const words = scheduleWords(useIndustry().pack);
  const [mode, setMode] = useState<"view" | "edit" | "pay">("view");
  const [confirm, setConfirm] = useState<"end" | "delete" | null>(null);
  const [busy, start] = useTransition();

  function setStatus(status: "ACTIVE" | "PAUSED" | "ENDED", done: string) {
    start(async () => {
      const res = await setPledgeStatusAction(pledge.id, status).catch(() => null);
      setConfirm(null);
      if (res?.ok) {
        notify.success(done);
        onChanged();
      } else notify.error(res?.error.message ?? "That didn't save. Try again.");
    });
  }
  function remove() {
    start(async () => {
      const res = await deletePledgeAction(pledge.id).catch(() => null);
      setConfirm(null);
      if (res?.ok) {
        notify.success(`${pledge.purpose} deleted`);
        onDeleted();
      } else notify.error(res?.error.message ?? "That wasn't deleted. Try again.");
    });
  }

  if (mode === "edit") {
    return (
      <PledgeForm
        pledge={pledge}
        mobileMoney={mobileMoney}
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
          kind: "pledge",
          id: pledge.id,
          label: `${pledge.purpose}, ${pledge.account.name}`,
          amount: pledge.amount,
          hasPhone: pledge.hasPhone,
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

  const facts: [string, React.ReactNode][] = [
    ["From", pledge.account.name],
    ["Amount", `${fmt.money(pledge.amount)} ${FREQUENCY_SUFFIX[pledge.frequency]}`],
    [
      "Next due",
      pledge.nextDueAt ? (
        <>
          {fmt.day(pledge.nextDueAt, { year: true })}
          {pledge.due !== "none" && pledge.due !== "upcoming" && (
            <Pill strong={pledge.due === "overdue"} className="ml-2">
              {DUE_LABEL[pledge.due]}
            </Pill>
          )}
        </>
      ) : (
        "Nothing more due"
      ),
    ],
    [
      "Paid so far",
      `${fmt.money(pledge.paid)} in ${pledge.payments} ${pledge.payments === 1 ? "payment" : "payments"}`,
    ],
    ["Mobile money", pledge.phoneMasked ?? "No number saved"],
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Pill strong={pledge.status === "ACTIVE"}>{PLEDGE_STATUS_LABEL[pledge.status]}</Pill>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2.5 text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-mute">{k}</dt>
            <dd className="min-w-0 font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {pledge.canEdit && (
        <div className="flex flex-wrap gap-2">
          {pledge.status !== "ENDED" && (
            <AppButton icon={Wallet} onClick={() => setMode("pay")}>
              Take a payment
            </AppButton>
          )}
          <AppButton variant="secondary" icon={Pencil} onClick={() => setMode("edit")}>
            Edit
          </AppButton>
          {pledge.status === "ACTIVE" && (
            <AppButton
              variant="tertiary"
              icon={Pause}
              loading={busy}
              onClick={() => setStatus("PAUSED", "Paused")}
            >
              Pause
            </AppButton>
          )}
          {pledge.status !== "ACTIVE" && (
            <AppButton
              variant="tertiary"
              icon={Play}
              loading={busy}
              onClick={() => setStatus("ACTIVE", "Active again")}
            >
              {pledge.status === "ENDED" ? "Start again" : "Resume"}
            </AppButton>
          )}
          {pledge.status !== "ENDED" && (
            <AppButton variant="tertiary" icon={Square} onClick={() => setConfirm("end")}>
              End
            </AppButton>
          )}
          <AppButton variant="destructive" icon={Trash2} onClick={() => setConfirm("delete")}>
            Delete
          </AppButton>
        </div>
      )}
      <section aria-label="Payments" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Payments</h3>
        {pledge.history.length === 0 ? (
          <p className="text-mute text-sm">No payments yet. Take one when it comes in.</p>
        ) : (
          <ul className="divide-line flex flex-col divide-y">
            {pledge.history.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">
                    {fmt.day(p.paidAt ?? p.createdAt, { year: true })}
                  </span>
                  <span className="text-mute">{` · ${methodLabel(p.method)} · ${PAYMENT_STATUS_LABEL[p.status]}`}</span>
                  {p.receiptNumber && (
                    <span className="text-mute">
                      {" · "}
                      <span className="whitespace-nowrap">{p.receiptNumber}</span>
                    </span>
                  )}
                </span>
                <span className="font-semibold tabular-nums">{fmt.money(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={confirm === "end"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`End ${pledge.purpose}?`}
        description={`Nothing more will fall due. The payments already taken stay. You can start it again later.`}
        actionLabel="End it"
        icon={Square}
        busy={busy}
        onConfirm={() => setStatus("ENDED", "Ended")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete ${pledge.purpose}?`}
        description={
          pledge.history.length > 0
            ? `This ${words.one} has payments against it, so it cannot be deleted. End it instead.`
            : `This removes the ${words.one} from ${pledge.account.name}. This cannot be undone.`
        }
        actionLabel="Delete"
        destructive
        busy={busy}
        actionDisabled={pledge.history.length > 0}
        onConfirm={remove}
      />
    </div>
  );
}
