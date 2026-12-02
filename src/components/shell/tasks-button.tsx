"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ListChecks } from "lucide-react";

import { overdueBadge } from "@/modules/tasks/service";

/** How often the count refreshes while the page is open. */
const POLL_MS = 60_000;

/**
 * My tasks, in the top bar (E14-02): opens the Tasks page and carries the number of overdue
 * tasks. Refreshes every minute and straight after a task changes anywhere in the app.
 */
export function TasksButton() {
  const [overdue, setOverdue] = useState(0);
  const inflight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    try {
      const res = await fetch("/api/v1/tasks/summary", { signal: ctrl.signal, cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { data: { overdue: number } };
      setOverdue(body.data.overdue);
    } catch {
      // Keep the last count; the next poll tries again.
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    const onChange = () => void load();
    window.addEventListener("ballo:tasks-changed", onChange);
    return () => {
      clearInterval(t);
      window.removeEventListener("ballo:tasks-changed", onChange);
      inflight.current?.abort();
    };
  }, [load]);

  const badge = overdueBadge(overdue);
  const label = overdue > 0 ? `My tasks, ${overdue} overdue` : "My tasks";
  return (
    <Link
      href="/tasks"
      aria-label={label}
      title={label}
      className="bg-card hover:bg-soft relative grid size-11 place-items-center rounded-full transition-colors"
    >
      <ListChecks className="size-[17px]" />
      {badge && (
        <span
          data-testid="tasks-badge"
          className="bg-ink text-shell border-card absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full border-2 px-1 text-[10px] leading-none font-bold tabular-nums"
        >
          {badge}
        </span>
      )}
    </Link>
  );
}
