"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Loader2, Settings2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";

import { AlertPreferencesView } from "./alert-preferences";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/modules/notifications/actions";
import { unreadBadge } from "@/modules/notifications/service";
import type { NotificationFeed, NotificationView } from "@/modules/notifications/types";

/** How often the bell checks for new notifications while the page is open. */
const POLL_MS = 60_000;

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; feed: NotificationFeed };

/**
 * The bell in the top bar: a dot with the unread count when there is something new, and a
 * panel with the latest notifications. Refreshes every minute and whenever the panel opens.
 */
export function NotificationBell({ insightsHref = null }: { insightsHref?: string | null }) {
  const router = useRouter();
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ status: "loading" });
  const [marking, setMarking] = useState(false);
  const [view, setView] = useState<"feed" | "email">("feed");
  const inflight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    try {
      const res = await fetch("/api/v1/notifications", { signal: ctrl.signal, cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { data: NotificationFeed };
      setState({ status: "ready", feed: body.data });
    } catch {
      if (ctrl.signal.aborted) return;
      // Keep showing what we had; only an empty panel turns into the error state.
      setState((s) => (s.status === "ready" ? s : { status: "error" }));
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      clearInterval(t);
      inflight.current?.abort();
    };
  }, [load]);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setView("feed");
      void load();
    }
  }

  const unread = state.status === "ready" ? state.feed.unread : 0;
  const badge = unreadBadge(unread);

  function markLocally(ids: string[] | "all") {
    setState((s) => {
      if (s.status !== "ready") return s;
      const items = s.feed.items.map((n) =>
        ids === "all" || ids.includes(n.id) ? { ...n, read: true } : n,
      );
      const changed = s.feed.items.filter(
        (n) => !n.read && (ids === "all" || ids.includes(n.id)),
      ).length;
      return {
        status: "ready",
        feed: { items, unread: ids === "all" ? 0 : Math.max(0, s.feed.unread - changed) },
      };
    });
  }

  async function openItem(n: NotificationView) {
    setOpen(false);
    if (!n.read) {
      markLocally([n.id]);
      void markNotificationReadAction(n.id).then((r) => {
        if (!r.ok) void load();
      });
    }
    if (n.href) router.push(n.href);
  }

  async function markAll() {
    setMarking(true);
    const r = await markAllNotificationsReadAction();
    setMarking(false);
    if (r.ok) markLocally("all");
    else notify.error(r.error.message);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        aria-label={badge ? `Notifications, ${unread} unread` : "Notifications"}
        title="Notifications"
        className="bg-card hover:bg-soft relative grid size-11 place-items-center rounded-full transition-colors"
      >
        <Bell className="size-[17px]" />
        {badge && (
          <span
            data-testid="notification-badge"
            className="bg-ink text-shell border-card absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full border-2 px-1 text-[10px] leading-none font-bold tabular-nums"
          >
            {badge}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={8}
        aria-label="Notifications"
        className="bg-card text-ink border-line flex max-h-[min(560px,calc(100dvh-96px))] w-[min(380px,calc(100vw-16px))] flex-col gap-0 overflow-hidden rounded-3xl border p-0 shadow-[0_24px_60px_rgb(0_0_0/0.16)]"
      >
        {view === "email" && <AlertPreferencesView onBack={() => setView("feed")} />}
        {view === "feed" && (
          <>
            <div className="border-line flex items-center gap-2 border-b px-4 py-3">
              <h2 className="flex-1 text-[15px] font-semibold">Notifications</h2>
              {unread > 0 && (
                <button
                  type="button"
                  onClick={markAll}
                  disabled={marking}
                  className="text-mute hover:text-ink hover:bg-soft inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] font-semibold transition-colors disabled:opacity-40"
                >
                  {marking ? (
                    <Loader2 aria-hidden className="size-3.5 animate-spin" />
                  ) : (
                    <CheckCheck aria-hidden className="size-3.5" />
                  )}
                  Mark all read
                </button>
              )}
              <button
                type="button"
                onClick={() => setView("email")}
                aria-label="Email alerts"
                title="Email alerts"
                className="text-mute hover:text-ink hover:bg-soft grid size-9 place-items-center rounded-full transition-colors"
              >
                <Settings2 aria-hidden className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {state.status === "loading" && (
                <div
                  className="flex flex-col gap-1.5"
                  aria-label="Loading notifications"
                  role="status"
                >
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex gap-3 rounded-2xl p-3">
                      <span className="bg-soft mt-1 size-2 shrink-0 rounded-full" />
                      <span className="flex flex-1 flex-col gap-2">
                        <span className="bg-soft h-3 w-2/3 animate-pulse rounded" />
                        <span className="bg-soft h-3 w-full animate-pulse rounded" />
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {state.status === "error" && (
                <div
                  role="alert"
                  className="flex flex-col items-center gap-3 px-4 py-8 text-center"
                >
                  <p className="text-sm font-semibold">Couldn&apos;t load notifications</p>
                  <p className="text-mute text-[13px]">Check your connection, then try again.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setState({ status: "loading" });
                      void load();
                    }}
                    className="bg-soft hover:bg-line rounded-full px-4 py-2 text-[13px] font-semibold"
                  >
                    Retry
                  </button>
                </div>
              )}
              {state.status === "ready" && state.feed.items.length === 0 && (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                  <span className="bg-soft grid size-11 place-items-center rounded-full">
                    <Bell aria-hidden className="size-[18px]" />
                  </span>
                  <p className="text-sm font-semibold">You&apos;re all caught up</p>
                  <p className="text-mute max-w-[260px] text-[13px]">
                    Deal moves, new leads and insights on your accounts show up here.
                  </p>
                </div>
              )}
              {state.status === "ready" && state.feed.items.length > 0 && (
                <ul className="flex flex-col gap-0.5">
                  {state.feed.items.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => openItem(n)}
                        data-unread={!n.read || undefined}
                        className={cn(
                          "hover:bg-soft focus-visible:bg-soft flex w-full gap-3 rounded-2xl p-3 text-left transition-colors outline-none",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "mt-1.5 size-2 shrink-0 rounded-full",
                            n.read ? "bg-transparent" : "bg-signal ring-ink/20 ring-1",
                          )}
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span
                            className={cn(
                              "text-sm leading-snug",
                              n.read ? "font-medium" : "font-semibold",
                            )}
                          >
                            {!n.read && <span className="sr-only">Unread: </span>}
                            {n.title}
                          </span>
                          <span className="text-mute line-clamp-2 text-[13px] leading-snug">
                            {n.body}
                          </span>
                          <time
                            dateTime={n.createdAt}
                            title={fmt.dateTime(n.createdAt)}
                            className="text-mute mt-0.5 text-xs"
                          >
                            {fmt.relative(n.createdAt)}
                          </time>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {insightsHref && (
              <div className="border-line border-t p-2">
                <Link
                  href={insightsHref}
                  onClick={() => setOpen(false)}
                  className="hover:bg-soft block rounded-2xl px-3 py-2.5 text-center text-[13px] font-semibold"
                >
                  Open the insights feed
                </Link>
              </div>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
