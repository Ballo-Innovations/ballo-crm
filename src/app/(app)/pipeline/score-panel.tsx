"use client";

import Link from "next/link";
import { ArrowRight, Minus, Plus } from "lucide-react";

import { EmptyState } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { ActionTarget, ScoreView } from "@/modules/intelligence/types";

const title = "text-mute text-xs font-semibold tracking-[0.06em] uppercase";

/** Bands sized to their score ranges: Bronze <35, Silver 35-54, Gold 55-74, Platinum 75+. */
const BANDS = [
  { grade: "BRONZE", label: "Bronze", fr: 35 },
  { grade: "SILVER", label: "Silver", fr: 20 },
  { grade: "GOLD", label: "Gold", fr: 20 },
  { grade: "PLATINUM", label: "Platinum", fr: 25 },
] as const;

/**
 * The Score tab of the deal drawer (E4-03; design system, "Score explanation"): summary card,
 * where the points went, every factor with its sign, the grade scale, next best actions and
 * the score history. It only lays out the view model from `getScoreView`.
 */
export function ScorePanel({
  score,
  onAction,
  actionHref = {},
}: {
  score: ScoreView | null;
  /** Null for a read-only user: actions are shown but not clickable. */
  onAction: ((target: ActionTarget) => void) | null;
  /** Actions done on another page (log a tour, open the account) are links. */
  actionHref?: Partial<Record<ActionTarget, string>>;
}) {
  const fmt = useFormat();
  if (!score) {
    return (
      <EmptyState
        title="No score yet"
        text="This deal has not been scored. Change it, or log an activity, and its score appears here."
        actions={null}
      />
    );
  }
  const [reasonHead, ...reasonTail] = (score.summary.worst ?? "").split(" (");
  const reasonRest = reasonTail.length ? ` (${reasonTail.join(" (")}` : "";

  return (
    <div className="flex flex-col gap-3.5">
      <section
        aria-label="Score summary"
        className="bg-ink text-shell flex flex-col gap-2.5 rounded-[20px] p-[18px]"
      >
        <div className="flex items-center justify-between">
          <p className="text-[40px] leading-none font-bold tabular-nums">
            <span data-testid="score-value">{score.score}</span>
            <small className="text-base font-bold opacity-60"> / 100</small>
            {score.change !== null && (
              <span
                data-testid="score-change"
                title="Change since yesterday"
                className="bg-shell text-ink ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-bold"
              >
                {score.change > 0 ? `+${score.change}` : `−${-score.change}`}
              </span>
            )}
          </p>
          <span
            data-testid="score-grade"
            className="bg-shell text-ink rounded-full px-3 py-[5px] text-xs font-semibold whitespace-nowrap"
          >
            {BANDS.find((b) => b.grade === score.grade)!.label}
          </span>
        </div>
        <p data-testid="score-reason" className="text-sm leading-[1.55] opacity-90">
          It is in <b className="font-bold">{score.summary.stage}</b>, which starts it at{" "}
          {score.summary.start}.{" "}
          {score.summary.worst ? (
            <>
              It loses most on <b className="font-bold">{reasonHead}</b>
              {reasonRest}
              {score.summary.others > 0 &&
                ` and ${score.summary.others} other ${score.summary.others === 1 ? "factor" : "factors"}`}
              .
            </>
          ) : (
            "Nothing is holding it back."
          )}
        </p>
        <p className="text-[13px] opacity-65">
          Weighted value {fmt.moneyCompact(score.weightedValue)}
        </p>
      </section>

      <section aria-labelledby="score-waterfall-h" className="flex flex-col gap-1.5">
        <h3 id="score-waterfall-h" className={title}>
          Where the points went
        </h3>
        <p className="sr-only">{score.waterfallText}</p>
        <div aria-hidden className="flex flex-col gap-1.5">
          {score.waterfall.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-[92px_1fr_34px] items-center gap-2 text-xs"
            >
              <span
                className={cn(
                  "truncate",
                  row.kind === "total" ? "text-ink font-bold" : "text-mute",
                )}
              >
                {row.label}
              </span>
              <span className="bg-soft relative h-[22px] rounded-lg">
                <span
                  className={cn(
                    "absolute inset-y-[3px] rounded-md transition-[left,width] duration-[400ms] motion-reduce:transition-none",
                    row.kind === "drop"
                      ? "bg-[repeating-linear-gradient(45deg,var(--bar2)_0_4px,var(--line)_4px_8px)]"
                      : "bg-ink",
                  )}
                  style={{ left: `${row.from}%`, width: `${row.to - row.from}%` }}
                />
              </span>
              <span className="text-right font-bold tabular-nums">
                {row.points < 0 ? `−${-row.points}` : row.points}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="score-factors-h" className="flex flex-col gap-1.5">
        <h3 id="score-factors-h" className={title}>
          All factors
        </h3>
        <ul className="flex flex-col">
          {score.factors.map((f) => (
            <li
              key={f.key}
              data-testid={`factor-${f.key}`}
              className="border-line flex items-center gap-2.5 border-b py-2 text-[13px] last:border-b-0"
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full",
                  f.impact === "+" ? "bg-ink text-shell" : "bg-soft border-line border",
                )}
              >
                {f.impact === "+" ? <Plus className="size-3" /> : <Minus className="size-3" />}
              </span>
              <span className="sr-only">{f.impact === "+" ? "Helps:" : "Holds it back:"}</span>
              <span className="min-w-0 flex-1">{f.label}</span>
              <span className="text-mute shrink-0 text-xs font-semibold tabular-nums">
                ×{f.multiplier}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="score-grade-h" className="flex flex-col gap-1.5">
        <h3 id="score-grade-h" className={title}>
          Grade · <span data-testid="grade-note">{score.gradeNote}</span>
        </h3>
        <div className="relative mt-[18px]" aria-hidden>
          <div className="grid h-3 grid-cols-[35fr_20fr_20fr_25fr] gap-[3px]">
            {BANDS.map((b) => (
              <i
                key={b.grade}
                className={cn("rounded", b.grade === score.grade ? "bg-ink" : "bg-line")}
              />
            ))}
          </div>
          <span
            className="bg-ink absolute top-0 h-3 w-0.5 rounded-sm transition-[left] duration-[400ms] motion-reduce:transition-none"
            style={{ left: `${Math.min(99, Math.max(1, score.score))}%` }}
          >
            <span className="bg-ink text-shell absolute -top-5 left-1/2 -translate-x-1/2 rounded-full px-[7px] py-px text-[11px] font-bold">
              {score.score}
            </span>
          </span>
          <div className="text-mute mt-1 grid grid-cols-[35fr_20fr_20fr_25fr] gap-[3px] text-[11px]">
            {BANDS.map((b) => (
              <span key={b.grade}>{b.label}</span>
            ))}
          </div>
        </div>
      </section>

      {score.actions.length > 0 && (
        <section aria-labelledby="score-actions-h" className="flex flex-col gap-1.5">
          <h3 id="score-actions-h" className={title}>
            Next best actions
          </h3>
          <ul className="flex flex-col gap-1.5">
            {score.actions.map((a) => {
              const body = (
                <>
                  <span
                    aria-hidden
                    className="bg-ink text-shell grid size-[22px] shrink-0 place-items-center rounded-full"
                  >
                    <ArrowRight className="size-3" />
                  </span>
                  <span className="min-w-0 flex-1">{a.label}</span>
                  {a.gain > 0 && (
                    <span className="text-mute shrink-0 text-xs font-bold tabular-nums">
                      +{a.gain}
                      <span className="sr-only"> points</span>
                    </span>
                  )}
                </>
              );
              const row =
                "bg-soft flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[13px] font-medium";
              return (
                <li key={a.label}>
                  {onAction && actionHref[a.target] ? (
                    <Link
                      href={actionHref[a.target]!}
                      className={cn(row, "hover:bg-line transition-colors")}
                    >
                      {body}
                    </Link>
                  ) : onAction ? (
                    <button
                      type="button"
                      onClick={() => onAction(a.target)}
                      className={cn(row, "hover:bg-line transition-colors")}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className={row}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="score-history-h" className="flex flex-col gap-1.5">
        <h3 id="score-history-h" className={title}>
          Score history
        </h3>
        <Sparkline history={score.history} />
      </section>
    </div>
  );
}

/** The score over time as a small line; one point is a dot and a sentence. */
function Sparkline({ history }: { history: ScoreView["history"] }) {
  const fmt = useFormat();
  if (!history.length) return <p className="text-mute text-[13px]">No changes recorded yet.</p>;
  const first = history[0]!;
  const last = history.at(-1)!;
  const W = 320;
  const H = 44;
  const x = (i: number) =>
    history.length === 1 ? W / 2 : 4 + (i * (W - 8)) / (history.length - 1);
  const y = (s: number) => H - 4 - (s / 100) * (H - 8);
  const text =
    history.length === 1
      ? `Scored ${last.score} on ${fmt.date(last.at)}.`
      : `${history.length} points: ${first.score} on ${fmt.date(first.at)} to ${last.score} on ${fmt.date(last.at)}.`;
  return (
    <div className="bg-soft rounded-[14px] px-3 py-2.5">
      <svg
        role="img"
        aria-label={`Score history. ${text}`}
        data-testid="score-sparkline"
        data-points={history.length}
        viewBox={`0 0 ${W} ${H}`}
        className="text-ink h-11 w-full"
        preserveAspectRatio="none"
      >
        {history.length > 1 && (
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            points={history.map((h, i) => `${x(i)},${y(h.score)}`).join(" ")}
          />
        )}
        <circle cx={x(history.length - 1)} cy={y(last.score)} r="3" fill="currentColor" />
      </svg>
      <p className="text-mute text-xs">{text}</p>
    </div>
  );
}
