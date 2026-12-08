"use client";

import Link from "next/link";
import { Check } from "lucide-react";

import { BrutusAvatar } from "@/components/brutus/brutus-avatar";
import { cn } from "@/lib/utils";
import type { SetupChecklist } from "@/modules/onboarding/chat-service";

/**
 * D2: what the Brutus dock shows an admin whose setup is unfinished. What is done, what is left
 * and one Continue, which goes back into the same saved conversation on /onboarding.
 */
export function SetupChecklistView({
  company,
  setup,
  onChat,
}: {
  company: string;
  setup: SetupChecklist;
  /** Leaves the checklist for the normal chat. */
  onChat: () => void;
}) {
  const all = setup.done === setup.total;
  return (
    <div className="flex flex-1 flex-col pb-2">
      <div className="flex flex-1 flex-col justify-center gap-5">
        <BrutusAvatar size={72} shadow />
        <h3 className="text-[19px] leading-snug font-bold">
          {all ? `${company} is ready to finish.` : `${company} is almost set up.`}
        </h3>
        <div
          role="progressbar"
          aria-label={`${setup.done} of ${setup.total} steps done`}
          aria-valuemin={0}
          aria-valuemax={setup.total}
          aria-valuenow={setup.done}
          aria-valuetext={`${setup.done} of ${setup.total} steps done`}
          className="flex gap-1.5"
        >
          {setup.steps.map((s) => (
            <i
              key={s.label}
              className={cn("h-[5px] flex-1 rounded-full", s.done ? "bg-ink" : "bg-line")}
            />
          ))}
        </div>
        <ol className="flex flex-col gap-3 text-[14.5px]">
          {setup.steps.map((s, i) => (
            <li
              key={s.label}
              aria-current={s.current ? "step" : undefined}
              className={cn("flex items-start gap-3", s.current && "font-extrabold")}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-[22px] shrink-0 place-items-center rounded-full text-xs font-extrabold",
                  s.done
                    ? "bg-signal text-signal-fg"
                    : s.current
                      ? "bg-ink text-main"
                      : "bg-soft text-mute",
                )}
              >
                {s.done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0 pt-px">
                {s.label}
                {s.detail && <span className="text-mute">: {s.detail}</span>}
                <span className="sr-only">{s.done ? " (done)" : " (not done yet)"}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
      <Link
        href="/onboarding"
        className="bg-signal text-signal-fg focus-visible:ring-ink mt-4 grid h-[50px] place-items-center rounded-full text-[15px] font-extrabold outline-none focus-visible:ring-2"
      >
        {all ? "Check it and finish" : "Continue setup"}
      </Link>
      <button
        type="button"
        onClick={onChat}
        className="text-mute hover:text-ink mt-2 self-center rounded-full px-3 py-1.5 text-[13px] font-semibold underline-offset-2 hover:underline"
      >
        Ask Brutus something else
      </button>
      <p className="text-mute mt-1 text-center text-xs">Your answers are saved.</p>
    </div>
  );
}
