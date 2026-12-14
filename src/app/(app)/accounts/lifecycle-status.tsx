import type { Lifecycle } from "@prisma/client";

import { cn } from "@/lib/utils";

/** Dot colour per lifecycle: black for live accounts, lime while onboarding, red at risk. */
const DOT: Record<Lifecycle, string> = {
  PROSPECT: "bg-bar2",
  ONBOARDING: "bg-signal ring-1 ring-black/20",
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
