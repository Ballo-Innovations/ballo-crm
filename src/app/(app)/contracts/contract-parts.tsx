import type { ContractStatus } from "@prisma/client";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  CONTRACT_STEPS,
  markdownBlocks,
  stepIndex,
  unresolvedFields,
} from "@/modules/contracts/service";
import { CONTRACT_STATUS_LABEL } from "@/modules/contracts/types";

/** The merged contract as the reader sees it; leftover {{fields}} are marked in red. */
export function ContractText({ text, className }: { text: string; className?: string }) {
  const mark = (s: string) =>
    s.split(/(\{\{[^{}]*\}\})/g).map((part, i) =>
      unresolvedFields(part).length ? (
        <mark key={i} className="bg-danger/15 text-danger rounded px-1">
          {part}
        </mark>
      ) : (
        part
      ),
    );
  return (
    <div
      data-contract-text
      className={cn("flex flex-col gap-2 text-sm leading-relaxed", className)}
    >
      {markdownBlocks(text).map((b, i) =>
        b.kind === "hr" ? (
          <hr key={i} className="border-line" />
        ) : b.kind === "h1" ? (
          <h3 key={i} className="text-lg font-bold">
            {mark(b.text)}
          </h3>
        ) : b.kind === "h2" ? (
          <h4 key={i} className="pt-2 font-semibold">
            {mark(b.text)}
          </h4>
        ) : b.kind === "li" ? (
          <p key={i} className="pl-4 -indent-3">
            - {mark(b.text)}
          </p>
        ) : (
          <p key={i}>{mark(b.text)}</p>
        ),
      )}
    </div>
  );
}

/** Progress bar per the design system: Draft, Sent, Partially signed, Signed. */
export function ContractProgress({ status }: { status: ContractStatus }) {
  const at = stepIndex(status);
  return (
    <ol aria-label="Contract progress" className="grid grid-cols-4 gap-1.5">
      {CONTRACT_STEPS.map((step, i) => {
        const done = i < at || (i === at && step === "SIGNED");
        const current = i === at && !done;
        return (
          <li
            key={step}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex flex-col gap-1.5 text-xs font-semibold",
              done || current ? "text-ink" : "text-mute",
            )}
          >
            <span className="bg-line relative h-2 overflow-hidden rounded-full">
              {done && <span className="bg-ink absolute inset-0" />}
              {current && (
                <span className="bg-ink absolute inset-y-0 left-0 w-[45%] rounded-full motion-safe:animate-pulse" />
              )}
            </span>
            <span className="flex items-center gap-1">
              {done && <Check className="size-3" aria-hidden />}
              {CONTRACT_STATUS_LABEL[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
