import Link from "next/link";

import { RISK_LABEL } from "@/modules/dealrisk/service";
import type { RiskByRepView } from "@/modules/dealrisk/types";

/**
 * Intelligence, for managers and admins (E16-06): the open risk flags on deals, grouped by the
 * rep who owns the deal, each with the words that caused it and a link to the deal.
 */
export function RiskByRepCard({ view }: { view: RiskByRepView | "error" }) {
  return (
    <section
      aria-labelledby="risk-by-rep"
      data-testid="risk-by-rep"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <div className="flex flex-col gap-1">
        <h2 id="risk-by-rep" className="text-lg font-semibold">
          Deal risk flags by rep
        </h2>
        <p className="text-mute text-sm">
          What the rules noticed in confirmed call and meeting summaries. Flags are advice and do
          not change a deal&apos;s score.
        </p>
      </div>
      {view === "error" ? (
        <p className="bg-soft rounded-2xl px-3 py-2 text-sm">
          The risk flags didn&apos;t load. Reload the page to try again.
        </p>
      ) : view.total === 0 ? (
        <p className="text-mute text-sm">
          No open risk flags. They appear once reps confirm the summaries of their calls and
          meetings.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {view.reps.map((rep, i) => (
            <li key={rep.ownerId}>
              <details className="border-line rounded-2xl border" open={i === 0}>
                <summary className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span className="font-medium">{rep.ownerName}</span>
                  <span className="text-mute tabular-nums">
                    {rep.flags.length} {rep.flags.length === 1 ? "flag" : "flags"}
                  </span>
                </summary>
                <ul className="border-line flex flex-col gap-3 border-t px-3 py-3">
                  {rep.flags.map((f) => (
                    <li key={f.id} className="flex flex-col gap-1 text-sm">
                      <span>
                        <Link
                          href={`/pipeline?open=${f.dealId}`}
                          className="font-medium underline-offset-2 hover:underline"
                        >
                          {f.dealName}
                        </Link>
                        <span className="text-mute">: {RISK_LABEL[f.rule]}</span>
                      </span>
                      {f.quote && (
                        <span className="bg-soft rounded-xl px-3 py-2 text-xs whitespace-pre-line">
                          {f.quote}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
