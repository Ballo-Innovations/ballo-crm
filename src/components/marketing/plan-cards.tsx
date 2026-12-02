import Link from "next/link";
import { Check } from "lucide-react";

import { PLAN_ORDER, PLANS, planPriceLabel, TRIAL_DAYS } from "@/lib/plans";
import { cn } from "@/lib/utils";

import { HeroLink } from "./hero-link";

/**
 * The recommended plan sits on the always-dark island (like the closing panel), so it re-points
 * the colour tokens inside it and reads the same in both themes.
 */
const ISLAND_TOKENS = {
  "--ink": "#ffffff",
  "--shell": "#0d0d0d",
  "--card": "#1a1a1a",
  "--soft": "#222222",
  "--line": "#3a3a3a",
  "--mute": "#c4c4c4",
} as React.CSSProperties;

/** The three plans side by side, from `src/lib/plans.ts`. Used on the landing page and /pricing. */
export function PlanCards({ className }: { className?: string }) {
  return (
    <ul className={cn("grid gap-3 md:gap-4 lg:grid-cols-3", className)}>
      {PLAN_ORDER.map((id) => {
        const plan = PLANS[id];
        const listed = plan.pricePerSeat !== null;
        return (
          <li
            key={id}
            data-plan={id.toLowerCase()}
            style={plan.recommended ? ISLAND_TOKENS : undefined}
            className={cn(
              "rounded-card text-ink flex flex-col gap-6 p-6 md:p-7",
              plan.recommended
                ? "bg-[#0d0d0d] dark:bg-[#050505] dark:ring-1 dark:ring-[#2a2a2a]"
                : "border-line border",
            )}
          >
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-xl font-semibold">{plan.name}</h3>
                {plan.recommended && (
                  <span className="bg-signal text-signal-fg rounded-full px-2.5 py-0.5 text-xs font-semibold">
                    Recommended
                  </span>
                )}
              </div>
              <p className="text-mute text-[15px] text-pretty lg:min-h-[46px]">{plan.summary}</p>
            </div>

            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-[44px] leading-none font-bold tracking-[-0.04em] tabular-nums">
                {planPriceLabel(id)}
              </span>
              <span className="text-mute text-sm">
                {listed ? "per user, per month" : "priced for your team"}
              </span>
            </p>

            {plan.recommended ? (
              <HeroLink href={plan.href} className="h-[52px] self-start text-[15px]">
                {plan.cta}
              </HeroLink>
            ) : (
              <Link
                href={plan.href}
                className="bg-soft hover:bg-line flex h-[52px] items-center self-start rounded-full px-[26px] text-[15px] font-semibold transition-colors"
              >
                {plan.cta}
              </Link>
            )}

            <ul className="border-line flex flex-col gap-2.5 border-t pt-6 text-[15px]">
              {plan.highlights.map((line) => (
                <li key={line} className="flex items-start gap-2.5">
                  <Check className="mt-[3px] size-4 shrink-0" aria-hidden />
                  <span className="text-pretty">{line}</span>
                </li>
              ))}
            </ul>

            <p className="text-mute mt-auto text-[13px]">
              {listed
                ? `${TRIAL_DAYS}-day free trial. No card needed.`
                : `Starts with a ${TRIAL_DAYS}-day free trial.`}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
