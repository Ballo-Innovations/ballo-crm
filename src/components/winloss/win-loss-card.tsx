import type { WinLossView } from "@/modules/winloss/queries";
import type { Rate } from "@/modules/winloss/service";

const pct = (r: number) => `${Math.round(r * 100)}%`;

function Rates({ title, rows }: { title: string; rows: Rate[] }) {
  if (rows.length < 2) return null;
  return (
    <div>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <ul className="mt-2 flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-3 text-sm">
            <span className="w-32 shrink-0 truncate" title={r.name}>
              {r.name}
            </span>
            <span aria-hidden className="bg-soft h-2 flex-1 overflow-hidden rounded-full">
              <span
                className="bg-ink block h-full rounded-full"
                style={{ width: `${Math.max(3, r.rate * 100)}%` }}
              />
            </span>
            <span className="w-24 shrink-0 text-right tabular-nums">
              {pct(r.rate)}{" "}
              <span className="text-mute text-xs">
                {r.won}/{r.closed}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * E21-10: why deals are won and lost, from the organisation's closed deals. Worked out by rules;
 * the paragraph on top is Brutus's wording of those findings, or the findings themselves.
 */
export function WinLossCard({
  view,
  words,
}: {
  view: WinLossView | "error";
  words: { deals: string; groups: string };
}) {
  return (
    <section
      aria-labelledby="winloss-h"
      data-testid="win-loss"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="winloss-h" className="text-lg font-semibold">
          Why {words.deals} are won and lost
        </h2>
        <p className="text-mute text-sm">From your closed {words.deals} in the last two years.</p>
      </div>
      {view === "error" ? (
        <p className="text-mute text-sm" role="status">
          This didn&apos;t load. Reload the page to try again.
        </p>
      ) : !view.enough ? (
        <p className="bg-main text-mute rounded-2xl px-4 py-5 text-sm" data-testid="win-loss-empty">
          There {view.closed === 1 ? "is" : "are"} {view.closed} closed {words.deals} so far. With{" "}
          {view.needed} more, this shows what your wins have in common and where {words.deals} are
          lost.
        </p>
      ) : (
        <>
          {view.summary && view.source === "ai" && (
            <p className="text-[15px] leading-relaxed" data-testid="win-loss-summary">
              {view.summary}
            </p>
          )}
          <ul className="text-mute flex list-disc flex-col gap-1 ps-5 text-sm">
            {view.findings.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <div className="grid gap-5 md:grid-cols-2">
            <Rates title={`Win rate by ${words.groups}`} rows={view.groups} />
            <Rates title="Win rate by source" rows={view.sources} />
          </div>
          {view.lossReasons.length > 0 && (
            <div>
              <h3 className="text-[15px] font-semibold">Reasons for losing</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {view.lossReasons.map((r) => (
                  <li key={r.reason} className="bg-soft rounded-full px-3 py-1 text-sm">
                    {r.reason} <span className="font-semibold tabular-nums">{r.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
