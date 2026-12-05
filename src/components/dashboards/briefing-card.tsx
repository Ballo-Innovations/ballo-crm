"use client";

import { askBrutus } from "@/components/brutus/ask-event";

/**
 * The dark summary card on top of the executive dashboard: a ring with how many of today's
 * people were reached, one sentence on what still needs the user, and two ways in.
 */
export function BriefingCard({
  greeting,
  headline,
  detail,
  done,
  total,
}: {
  greeting: string;
  headline: string;
  detail: string;
  done: number;
  total: number;
}) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <section
      aria-labelledby="briefing-h"
      data-testid="briefing"
      className="flex flex-col items-start gap-5 rounded-card bg-[#0d0d0d] p-5 text-white md:flex-row md:items-center md:gap-7 md:p-7"
    >
      {total > 0 && (
        <div
          role="img"
          aria-label={`${done} of ${total} people on today's list reached`}
          className="grid size-[104px] shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(var(--signal) 0 ${pct}%, #333 0)` }}
        >
          <div className="grid size-[80px] place-items-center rounded-full bg-[#0d0d0d] text-center leading-tight">
            <span>
              <span className="block text-2xl font-bold tabular-nums">
                {done}/{total}
              </span>
              <span className="text-[11px] text-white/60">reached</span>
            </span>
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm text-white/60">{greeting}</p>
        <h2 id="briefing-h" className="mt-1 text-[22px] font-semibold leading-snug md:text-2xl">
          {headline}
        </h2>
        <p className="mt-2 max-w-[90ch] text-sm leading-relaxed text-white/70">{detail}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => askBrutus("Who should I contact today, and why?")}
            className="bg-signal text-signal-fg inline-flex h-10 items-center rounded-full px-4 text-sm font-semibold hover:opacity-90"
          >
            Ask Brutus why
          </button>
          {total > done && (
            <a
              href="#today-h"
              className="inline-flex h-10 items-center rounded-full border border-white/25 px-4 text-sm font-semibold hover:bg-white/10"
            >
              Start my list
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
