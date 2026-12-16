"use client";

import { useCallback, useRef, type KeyboardEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export type ViewOption<K extends string> = { key: K; label: string; icon: LucideIcon };

/**
 * How you view the same thing: List | Board | Calendar | Week (design system, "Tabs and
 * segmented controls"). Each option is a pill; the selected one turns ink with its icon in a
 * white circle. ← → move and select, Home and End jump to the ends. `compact` keeps only the
 * icons (the labels stay for screen readers and as a tooltip), for a phone toolbar.
 */
export function ViewSwitch<K extends string>({
  options,
  value,
  onChange,
  label = "View",
  compact = false,
  className,
}: {
  options: readonly ViewOption<K>[];
  value: K;
  onChange: (next: K) => void;
  /** The group's accessible name. */
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const last = options.length - 1;
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? i === last
          ? 0
          : i + 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? i === 0
            ? last
            : i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : -1;
    if (to < 0) return;
    e.preventDefault();
    refs.current[to]?.focus();
    if (options[to].key !== value) onChange(options[to].key);
  }

  return (
    <div role="radiogroup" aria-label={label} className={cn("flex shrink-0 gap-1.5", className)}>
      {options.map(({ key, label: text, icon: Icon }, i) => {
        const on = key === value;
        return (
          <button
            key={key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={compact ? text : undefined}
            title={compact ? text : undefined}
            tabIndex={on ? 0 : -1}
            onClick={() => !on && onChange(key)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "flex items-center gap-1.5 rounded-full py-[5px] text-sm font-medium transition-colors",
              compact ? "px-[5px]" : "pr-[13px] pl-[5px]",
              on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-[22px] place-items-center rounded-full",
                on ? "bg-shell text-ink" : "",
              )}
            >
              <Icon className="size-3.5" />
            </span>
            {!compact && text}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The selected view kept in the URL (`?layout=board`), so a reload or a shared link lands on
 * the same view. The first key is the default and leaves the parameter out; anything else in
 * the URL (filters, `?open=`) is kept.
 */
export function useViewParam<K extends string>(
  keys: readonly K[],
  param = "layout",
): [K, (next: K) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get(param);
  const value = keys.find((k) => k === raw) ?? keys[0];
  const set = useCallback(
    (next: K) => {
      const q = new URLSearchParams(params.toString());
      if (next === keys[0]) q.delete(param);
      else q.set(param, next);
      const s = q.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [params, router, pathname, keys, param],
  );
  return [value, set];
}
