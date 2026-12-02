"use client";

import { useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import { cn } from "@/lib/utils";
import { setMarketingConsentAction } from "@/modules/cims/actions";

/** Marketing consent on the account (E8-05): everyone who sees the account sees it; admins switch it. */
export function ConsentToggle({
  accountId,
  value,
  canEdit,
}: {
  accountId: string;
  value: boolean;
  canEdit: boolean;
}) {
  const [on, setOn] = useState(value);
  const [busy, start] = useTransition();
  return (
    <div className="bg-soft flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
      <span>
        <span className="block font-medium">Marketing consent</span>
        <span className="text-mute block text-xs">
          {on ? "May receive marketing email and SMS." : "No marketing email or SMS."}
        </span>
      </span>
      {canEdit ? (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Marketing consent"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const next = !on;
              setOn(next);
              const res = await setMarketingConsentAction(accountId, next);
              if (res.ok) notify.success(next ? "Consent recorded" : "Consent withdrawn");
              else {
                setOn(!next);
                notify.error(res.error.message);
              }
            })
          }
          className={cn(
            "relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60",
            on ? "bg-ink" : "bg-line",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "bg-card absolute top-1 left-1 size-5 rounded-full transition-transform",
              on && "translate-x-5",
            )}
          />
        </button>
      ) : (
        <span className="font-semibold">{on ? "Yes" : "No"}</span>
      )}
    </div>
  );
}
