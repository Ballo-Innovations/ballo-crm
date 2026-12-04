"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { setStepDoneAction } from "@/modules/handover/actions";
import type { MyHandoverStep } from "@/modules/handover/types";

/** My tasks (E19-04): the handover steps I own, overdue first, each done in one click. */
export function HandoverSteps({ steps }: { steps: MyHandoverStep[] | "error" }) {
  const router = useRouter();
  const fmt = useFormat();
  const [pending, start] = useTransition();
  if (steps === "error") {
    return (
      <p className="text-danger text-sm" role="alert">
        Your handover steps didn&apos;t load. Reload the page to try again.
      </p>
    );
  }
  if (!steps.length) return null;
  const overdue = steps.filter((s) => s.overdue).length;
  return (
    <section
      aria-labelledby="handover-steps-h"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      data-handover-steps
    >
      <div>
        <h2 id="handover-steps-h" className="text-lg font-semibold">
          Handover steps
        </h2>
        <p className="text-mute text-sm">
          Onboarding steps on won deals that you own
          {overdue ? `: ${overdue} overdue.` : "."}
        </p>
      </div>
      <ul className="flex flex-col gap-1.5">
        {steps.map((s) => (
          <li
            key={s.id}
            data-my-step={s.label}
            className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{s.label}</span>
              <Link
                href={`/accounts?open=${s.accountId}`}
                className="text-mute block truncate text-xs hover:underline"
              >
                {s.accountName} · {s.dealName}
                {s.dueAt ? ` · due ${fmt.date(s.dueAt)}` : ""}
              </Link>
            </span>
            {s.overdue && <Pill strong>Overdue</Pill>}
            <AppButton
              size="sm"
              variant="secondary"
              disabled={pending}
              aria-label={`Done: ${s.label}`}
              onClick={() =>
                start(async () => {
                  const res = await setStepDoneAction(s.id, true).catch(() => null);
                  if (!res?.ok)
                    notify.error(res?.error.message ?? "The step didn't change. Try again.");
                  else notify.success("Step done");
                  router.refresh();
                })
              }
            >
              Done
            </AppButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
