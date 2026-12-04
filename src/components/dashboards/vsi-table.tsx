import Link from "next/link";
import { ArrowDown, ArrowUp, Minus, Sparkle } from "lucide-react";

import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { formatGrowth, formatRate, sectorSlug } from "@/modules/dashboards/service";
import type { VsiRow } from "@/modules/dashboards/types";

/**
 * The Vertical Sales Index table (E6-02): sectors ranked by ARR, with a bar for the ARR, growth
 * against last quarter and last year, weighted pipeline, rank movement and penetration. The
 * movement is an arrow with words, never colour alone. `linkToSector` makes each sector a link to its drilldown (E6-03).
 */
export function VsiTable({
  rows,
  currency,
  linkToSector,
}: {
  rows: VsiRow[];
  /** The organisation's currency (E12-16). */
  currency: string;
  linkToSector?: boolean;
}) {
  const compact = (minor: number) => formatMoney(minor, currency, { compact: true });
  const top = Math.max(1, ...rows.map((r) => r.arr));
  if (rows.every((r) => r.accounts === 0)) {
    return <p className="text-mute text-sm">No accounts yet, so there is no index to rank.</p>;
  }
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table
        aria-label="Vertical Sales Index"
        className="w-full min-w-[720px] border-separate border-spacing-y-1.5 text-sm"
      >
        <thead>
          <tr className="text-mute text-left text-xs">
            <th scope="col" className="px-3 py-1 font-medium">
              Rank
            </th>
            <th scope="col" className="px-3 py-1 font-medium">
              Sector
            </th>
            <th scope="col" className="px-3 py-1 font-medium">
              ARR
            </th>
            <th scope="col" className="px-3 py-1 text-right font-medium">
              QoQ
            </th>
            <th scope="col" className="px-3 py-1 text-right font-medium">
              YoY
            </th>
            <th scope="col" className="px-3 py-1 text-right font-medium">
              Weighted pipeline
            </th>
            <th scope="col" className="px-3 py-1 text-right font-medium">
              Penetration
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.sector} data-testid="vsi-row" data-sector={r.sector} className="bg-soft">
              <td className="rounded-l-2xl px-3 py-2.5">
                <span className="flex items-center gap-2">
                  <span className="bg-card grid size-7 place-items-center rounded-full text-xs font-bold tabular-nums">
                    {r.rank}
                  </span>
                  <Movement row={r} />
                </span>
              </td>
              <th scope="row" className="px-3 py-2.5 text-left font-semibold">
                {linkToSector ? (
                  <Link href={`/forecast/vsi/${sectorSlug(r.sector)}`} className="hover:underline">
                    {r.name}
                  </Link>
                ) : (
                  r.name
                )}
              </th>
              <td className="px-3 py-2.5">
                <span className="flex items-center gap-2">
                  <span aria-hidden className="bg-card relative h-2.5 w-24 shrink-0 rounded-full">
                    <span
                      className="bg-ink absolute inset-y-0 left-0 rounded-full"
                      style={{ width: `${Math.round((r.arr / top) * 100)}%` }}
                    />
                  </span>
                  <span className="font-bold tabular-nums">{compact(r.arr)}</span>
                </span>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatGrowth(r.growthQoQ)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatGrowth(r.growthYoY)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{compact(r.pipeline)}</td>
              <td className="rounded-r-2xl px-3 py-2.5 text-right tabular-nums">
                {formatRate(r.penetration)}
                <span className="text-mute text-xs">
                  {" "}
                  ({r.customers} of {r.accounts})
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Up 2", "Down 1", "No change" or "New", each with its own icon. */
function Movement({ row }: { row: VsiRow }) {
  const m = row.movement;
  const [Icon, text] =
    m === null
      ? [Sparkle, "New"]
      : m > 0
        ? [ArrowUp, `Up ${m}`]
        : m < 0
          ? [ArrowDown, `Down ${-m}`]
          : [Minus, "No change"];
  return (
    <span
      data-testid="vsi-movement"
      title={
        row.priorRank === null
          ? "Had no recurring revenue at the start of the quarter"
          : `Rank ${row.priorRank} at the start of the quarter`
      }
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-semibold whitespace-nowrap",
        m ? "text-ink" : "text-mute",
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {text}
    </span>
  );
}
