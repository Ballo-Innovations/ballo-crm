import type { Lifecycle } from "@prisma/client";

import { cn } from "@/lib/utils";

/**
 * The dot per lifecycle, monochrome (page review: lime is never a status): a solid ink dot for
 * live accounts, an ink ring while onboarding (on its way to live), a quiet grey dot for
 * prospects and churned ones, red only at risk. Ink turns light in dark mode, so both read.
 */
const DOT: Record<Lifecycle, string> = {
  PROSPECT: "bg-bar2",
  ONBOARDING: "border-ink border-[1.5px]",
  ACTIVE: "bg-ink",
  AT_RISK: "bg-danger",
  CHURNED: "bg-bar2",
};

/** Lifecycle as a dot and its word (R5 design), not a pill. Never relies on colour alone. */
export function LifecycleStatus({ lifecycle, label }: { lifecycle: Lifecycle; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 whitespace-nowrap",
        lifecycle === "AT_RISK" && "text-danger font-medium",
        lifecycle === "CHURNED" && "text-mute",
      )}
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[lifecycle])} />
      {label}
    </span>
  );
}
