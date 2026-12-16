/** Content studio's form styles (the kit's fields), shared by the plan and the brand kit. */
export const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors aria-invalid:border-danger disabled:opacity-60";
export const areaClass =
  "bg-soft focus:bg-card focus:border-ink w-full min-w-0 rounded-[20px] border-[1.5px] border-transparent px-4 py-3 text-[15px] leading-relaxed outline-none transition-colors aria-invalid:border-danger disabled:opacity-60";
export const labelClass = "mb-1.5 block text-[13px] font-semibold";

/** A short id for a product or example in the kit, made in the browser. */
export function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** "Mon 4 Jan" for a day (YYYY-MM-DD), the same wherever the reader is. */
export function dayLabel(day: string, year = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}
