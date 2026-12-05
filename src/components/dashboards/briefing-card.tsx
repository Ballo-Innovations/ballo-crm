"use client";

import { askBrutus } from "@/components/brutus/ask-event";

/**
 * The dark summary card on top of each dashboard tab: an optional ring (done of total, or a
 * percentage), one sentence on what matters, a detail line, "Ask Brutus why" and one more way in.
 * Executive uses it for today's list; Sales, Forecast and Insights for their own headline.
 */
export function BriefingCard({
  greeting,
  headline,
  detail,
  ring,
  question = "Who should I contact today, and why?",
  next,
}: {
  greeting?: string;
  headline: string;
  detail: string;
  /** `value` 0 to 1 fills the ring; `label` is the big text inside it, `caption` the small. */
  ring?: { value: number; label: string; caption: string; aria: string };
  /** What "Ask Brutus why" asks. */
  question?: string;
  /** The second button: a link on the page or elsewhere. */
  next?: { label: string; href: string };
}) {
  const pct = ring ? Math.round(Math.min(1, Math.max(0, ring.value)) * 100) : 0;
  return (
    <section
      aria-labelledby="briefing-h"
      data-testid="briefing"
      className="rounded-card flex flex-col items-start gap-5 bg-[#0d0d0d] p-5 text-white md:flex-row md:items-center md:gap-7 md:p-7"
    >
      {ring && (
        <div
          role="img"
          aria-label={ring.aria}
          className="grid size-[104px] shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(var(--signal) 0 ${pct}%, #333 0)` }}
        >
          <div className="grid size-[80px] place-items-center rounded-full bg-[#0d0d0d] text-center leading-tight">
            <span>
              <span className="block text-2xl font-bold tabular-nums">{ring.label}</span>
              <span className="text-[11px] text-white/60">{ring.caption}</span>
            </span>
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1">
        {greeting && <p className="text-sm text-white/60">{greeting}</p>}
        <h2 id="briefing-h" className="mt-1 text-[22px] leading-snug font-semibold md:text-2xl">
          {headline}
        </h2>
        <p className="mt-2 max-w-[90ch] text-sm leading-relaxed text-white/70">{detail}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => askBrutus(question)}
            className="bg-signal text-signal-fg inline-flex h-10 items-center rounded-full px-4 text-sm font-semibold hover:opacity-90"
          >
            Ask Brutus why
          </button>
          {next && (
            <a
              href={next.href}
              className="inline-flex h-10 items-center rounded-full border border-white/25 px-4 text-sm font-semibold hover:bg-white/10"
            >
              {next.label}
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
