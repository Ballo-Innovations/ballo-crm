"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";
import { REJECT_REASONS } from "@/modules/leadgen/types";

const OTHER = "Other";

export type RejectReasonState = {
  choice: string;
  setChoice: (v: string) => void;
  other: string;
  setOther: (v: string) => void;
  /** The reason to send; empty until one is picked (or typed, for Other). */
  value: string;
  reset: () => void;
};

export function useRejectReason(): RejectReasonState {
  const [choice, setChoice] = useState("");
  const [other, setOther] = useState("");
  const value = choice === OTHER ? other.trim() : choice;
  return {
    choice,
    setChoice,
    other,
    setOther,
    value,
    reset: () => {
      setChoice("");
      setOther("");
    },
  };
}

/**
 * Why a suggestion is turned down (or a lead disqualified): one of a short list, or Other with
 * a few words.
 */
export function RejectReasonPicker({
  state,
  reasons = REJECT_REASONS,
}: {
  state: RejectReasonState;
  /** The short list; the review queue's rejection reasons unless given. */
  reasons?: readonly string[];
}) {
  return (
    <fieldset className="mt-4 flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-semibold">Reason</legend>
      <div role="radiogroup" aria-label="Reason" className="flex flex-col gap-1.5">
        {[...reasons, OTHER].map((r) => (
          <label
            key={r}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-sm transition-colors",
              state.choice === r
                ? "border-ink bg-soft font-semibold"
                : "border-line hover:border-ink",
            )}
          >
            <input
              type="radio"
              name="reject-reason"
              value={r}
              checked={state.choice === r}
              onChange={() => state.setChoice(r)}
              className="accent-[var(--ink)]"
            />
            {r}
          </label>
        ))}
      </div>
      {state.choice === OTHER && (
        <label className="mt-1.5 flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">Say why</span>
          <input
            value={state.other}
            onChange={(e) => state.setOther(e.target.value)}
            maxLength={300}
            autoFocus
            className="bg-soft focus:border-ink focus:bg-card h-11 rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none"
          />
        </label>
      )}
    </fieldset>
  );
}
