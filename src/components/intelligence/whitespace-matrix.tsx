import Link from "next/link";
import { Check, Star } from "lucide-react";

import { formatMoney } from "@/lib/money";
import type { WhitespaceMatrix as Matrix } from "@/modules/intelligence/recommender/types";

/**
 * Whitespace matrix (E5-05): accounts down, products across. A filled circle with a tick means
 * the account has the product; a star with a percentage means the rule engine recommends it,
 * with that adoption probability; a dash means neither. It scrolls sideways inside its own box
 * on narrow screens, with the account column pinned.
 */
export function WhitespaceMatrix({
  matrix,
  label,
  currency,
}: {
  matrix: Matrix;
  label: string;
  /** The organisation's currency (E12-16). */
  currency: string;
}) {
  const compact = (minor: number) => formatMoney(minor, currency, { compact: true });
  if (!matrix.rows.length) {
    return <p className="text-mute text-sm">No accounts to show whitespace for yet.</p>;
  }
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-mute flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="bg-ink text-shell grid size-4 place-items-center rounded-full">
            <Check aria-hidden className="size-2.5" />
          </span>
          Has it
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Star aria-hidden className="text-ink size-3.5" />
          Recommended, with adoption probability
        </span>
        <span data-testid="whitespace-total" className="text-ink font-semibold">
          Whitespace {compact(matrix.whitespaceValue)} a year at list price
        </span>
      </p>
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <table
          aria-label={label}
          className="w-full min-w-[640px] border-separate border-spacing-y-1 text-sm"
        >
          <thead>
            <tr className="text-mute text-xs">
              <th
                scope="col"
                className="bg-card sticky left-0 z-10 px-3 py-1 text-left font-medium"
              >
                Account
              </th>
              {matrix.products.map((p) => (
                <th
                  key={p.code}
                  scope="col"
                  title={p.name}
                  className="px-2 py-1 text-center font-medium"
                >
                  {p.code}
                </th>
              ))}
              <th scope="col" className="px-3 py-1 text-right font-medium">
                Whitespace
              </th>
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => (
              <tr key={row.id} data-testid="whitespace-row" className="bg-soft">
                <th
                  scope="row"
                  className="bg-soft sticky left-0 z-10 max-w-[180px] rounded-l-2xl px-3 py-2.5 text-left font-semibold"
                >
                  <Link
                    href={`/accounts?open=${row.id}`}
                    className="block truncate hover:underline"
                  >
                    {row.name}
                  </Link>
                </th>
                {row.cells.map((cell, i) => (
                  <td key={cell.code} data-state={cell.state} className="px-2 py-2.5 text-center">
                    {cell.state === "owned" ? (
                      <span
                        role="img"
                        aria-label={`Has ${matrix.products[i]!.name}`}
                        className="bg-ink text-shell mx-auto grid size-5 place-items-center rounded-full"
                      >
                        <Check aria-hidden className="size-3" />
                      </span>
                    ) : cell.state === "recommended" ? (
                      <span
                        aria-label={`${matrix.products[i]!.name} recommended, ${Math.round(cell.probability * 100)}%`}
                        className="inline-flex items-center gap-0.5 text-xs font-bold tabular-nums"
                      >
                        <Star aria-hidden className="size-3.5" />
                        {Math.round(cell.probability * 100)}%
                      </span>
                    ) : (
                      <span aria-label={`No ${matrix.products[i]!.name}`} className="text-mute">
                        -
                      </span>
                    )}
                  </td>
                ))}
                <td className="rounded-r-2xl px-3 py-2.5 text-right font-bold tabular-nums">
                  {row.whitespaceValue ? compact(row.whitespaceValue) : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
