import { CalendarCheck } from "lucide-react";

import { cn } from "@/lib/utils";

/** How many of the four columns the quiet note takes on a wide screen, by cards beside it. */
const SPAN = ["lg:col-span-4", "lg:col-span-3", "lg:col-span-2", "lg:col-span-1"] as const;

export type QuietNote = {
  /** What the cards left out would have shown, in one sentence. */
  line: string;
  /** What comes next (the next date something is due), or the next useful step. */
  detail?: React.ReactNode;
  action?: React.ReactNode;
};

/**
 * The row of KPI cards above a list, four across on a wide screen and two on a phone. The
 * caller leaves out a card that would read K0 or "from 0" (page review: zeros look broken) and
 * passes `quiet`, which says it in words and fills the rest of the row. With every card shown,
 * there is no note.
 */
export function FiguresRow({
  cards,
  quiet,
  label,
}: {
  cards: { key: string; card: React.ReactNode }[];
  quiet: QuietNote | null;
  /** The row's name for a screen reader: "Payment figures". */
  label: string;
}) {
  const shown = cards.slice(0, 4);
  const narrow = shown.length === 3;
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {shown.map(({ key, card }, i) => (
        <div
          key={key}
          className={cn(
            "grid",
            shown.length % 2 === 1 && i === shown.length - 1 && "max-lg:col-span-2",
          )}
        >
          {card}
        </div>
      ))}
      {quiet && shown.length < 4 && (
        <div
          data-quiet-note
          className={cn(
            "bg-card rounded-kpi col-span-2 flex flex-col gap-3.5 px-5 py-[22px] md:flex-row md:items-center",
            SPAN[shown.length],
            narrow && "lg:flex-col lg:justify-center lg:gap-2.5 lg:px-4 lg:text-center",
          )}
        >
          <span
            aria-hidden
            className="bg-soft grid size-[46px] shrink-0 place-items-center rounded-full max-md:hidden"
          >
            <CalendarCheck className="size-[18px]" />
          </span>
          <div className={cn("min-w-0 flex-1", narrow && "lg:flex-none")}>
            <p className="text-[15px] leading-snug font-semibold">{quiet.line}</p>
            {quiet.detail && (
              <p className="text-mute mt-1 text-[13px] leading-snug">{quiet.detail}</p>
            )}
          </div>
          {quiet.action && <div className="shrink-0">{quiet.action}</div>}
        </div>
      )}
    </div>
  );
}
