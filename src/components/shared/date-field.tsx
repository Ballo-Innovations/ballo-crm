"use client";

import { useId, useState } from "react";
import { CalendarDays } from "lucide-react";

import { useFormat } from "@/components/shared/organisation-locale";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-11-23" for a day picked in the calendar (local midnight), never shifted by a zone. */
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The calendar's day for "2026-11-23", or undefined for an empty or malformed value. */
function dayOf(iso: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

type DateFieldProps = {
  name: string;
  label: string;
  /** ISO date, "2026-11-23". */
  defaultValue: string;
  className?: string;
};

/**
 * A date field for a plain form (page review): the date reads "23 Nov 2026", never the
 * browser's 23/11/2026, a calendar opens under it (Esc closes it, focus goes back), and a
 * hidden input sends the ISO date under `name`, as a native date input would. When the page
 * comes back with another date (a link that changes the range), the field shows that one
 * rather than the date picked before, so it never sends a range the page is not showing.
 */
export function DateField(props: DateFieldProps) {
  return <PickedDate key={props.defaultValue} {...props} />;
}

function PickedDate({ name, label, defaultValue, className }: DateFieldProps) {
  const fmt = useFormat();
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const day = dayOf(value);
  const thisYear = new Date().getFullYear();
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <span id={`${id}-label`} className="text-[13px] font-semibold">
        {label}
      </span>
      <input type="hidden" name={name} value={value} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-labelledby={`${id}-label ${id}-value`}
            className="bg-soft hover:bg-line inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-sm font-normal tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-current"
          >
            <span id={`${id}-value`}>{day ? fmt.day(value) : "Pick a date"}</span>
            <CalendarDays aria-hidden className="text-mute size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={8}
          aria-label={label}
          // The calendar puts focus on the chosen day itself.
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="bg-card text-ink border-line w-auto rounded-3xl border p-2 shadow-[0_24px_60px_rgb(0_0_0/0.16)]"
        >
          <Calendar
            mode="single"
            selected={day}
            defaultMonth={day}
            onSelect={(d) => {
              if (!d) return;
              setValue(isoOf(d));
              setOpen(false);
            }}
            weekStartsOn={1}
            captionLayout="dropdown"
            startMonth={new Date(thisYear - 10, 0)}
            endMonth={new Date(thisYear + 5, 11)}
            autoFocus
            className="[--cell-size:--spacing(9)]"
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
