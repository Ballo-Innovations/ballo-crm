"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Content studio keeps everything in this browser (front end only): no server, no database.
 * Values load after the first render so the server HTML and the client agree.
 */
export function useStored<T>(
  key: string,
  initial: T,
): [T, (next: T | ((prev: T) => T)) => void, boolean] {
  const full = `ballo.studio.${key}`;
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(full);
      if (raw) setValue(JSON.parse(raw) as T);
    } catch {
      // A broken or blocked store starts fresh.
    }
    setReady(true);
  }, [full]);
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const v = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          window.localStorage.setItem(full, JSON.stringify(v));
        } catch {
          // Full or private mode: keep it for this visit.
        }
        return v;
      });
    },
    [full],
  );
  return [value, set, ready];
}

export const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors aria-invalid:border-danger";
export const areaClass =
  "bg-soft focus:bg-card focus:border-ink w-full min-w-0 rounded-[20px] border-[1.5px] border-transparent px-4 py-3 text-[15px] leading-relaxed outline-none transition-colors";
export const labelClass = "mb-1.5 block text-[13px] font-semibold";

export function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function when(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: "Africa/Lusaka",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
