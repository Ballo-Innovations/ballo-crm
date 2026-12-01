import { cn } from "@/lib/utils";

export type CompassMotion = "settle" | "spin" | "pulse";

/**
 * BalloCRM logo ("Lime north", docs/03-design/01-design-system.md "Logo and motion"): a compass
 * ring and needle in currentColor so they follow the theme, with the north half of the needle
 * in the lime signal. Matches src/app/icon.svg.
 *
 * Motion (all switched off by the global prefers-reduced-motion rule in globals.css):
 * - `settle`: the needle swings in and settles on north once (landing header on load).
 * - `spin`: the needle spins, "finding north" (the loader pill).
 * - `pulse`: the lime half breathes with a halo (Brutus thinking).
 * - Hover wobble: any `[data-logo-hover]` ancestor shakes the needle on hover.
 * - Scroll turn: set the `--needle-turn` CSS variable on an ancestor (landing header).
 *
 * Pass `label` when the mark stands alone; leave it out when the wordmark sits beside it.
 */
export function CompassMark({
  className,
  label,
  motion,
}: {
  className?: string;
  label?: string;
  motion?: CompassMotion;
}) {
  return (
    <svg
      viewBox="0 0 30 30"
      className={cn("size-[30px] shrink-0 overflow-visible", className)}
      data-compass-motion={motion}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <circle cx="15" cy="15" r="13" fill="none" stroke="currentColor" strokeWidth="3" />
      {motion === "pulse" && (
        <circle data-needle-halo="" cx="15" cy="10" r="3" fill="var(--signal)" />
      )}
      <g data-needle-turn="">
        <g data-needle="">
          <path d="M15 6l4 9h-8z" fill="var(--signal)" data-needle-north="" />
          <path d="M11 15h8l-4 9z" fill="currentColor" />
        </g>
      </g>
    </svg>
  );
}
