"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { CloudOff, CloudUpload } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import {
  formatRecent,
  parseRecent,
  pushRecent,
  queueCounts,
  refFromLocation,
} from "@/modules/offline/service";

import { read, write } from "./store";
import { OFFLINE_CHANGED, refreshSnapshot, sendQueue } from "./sync";

const REFRESH_MS = 5 * 60_000;

/**
 * The installed app's quiet half (E21-19), mounted in the shell while signed in: registers the
 * service worker, remembers the records the person opens, keeps the device's copy fresh and
 * sends anything done offline. It shows only when something is waiting or needs a decision.
 */
export function OfflineAgent() {
  const pathname = usePathname();
  const open = useSearchParams().get("open");
  const [counts, setCounts] = useState({ waiting: 0, attention: 0 });

  const recount = useCallback(async () => {
    setCounts(queueCounts((await read("queue")) ?? []));
  }, []);

  const sync = useCallback(async () => {
    if (!navigator.onLine) return;
    const outcome = await sendQueue().catch(() => null);
    if (outcome?.kind === "sent") {
      const done = outcome.results.filter((r) => r.status === "SYNCED").length;
      const stuck = outcome.results.length - done;
      if (done) notify.success(`${done} saved offline ${done === 1 ? "was" : "were"} sent`);
      if (stuck) notify.info(`${stuck} saved offline ${stuck === 1 ? "needs" : "need"} a look`);
    }
    await refreshSnapshot().catch(() => null);
    await recount();
  }, [recount]);

  // Once per visit: the service worker, a fresh copy, the queue.
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then(() => navigator.serviceWorker.ready)
        .then((registration) => registration.active?.postMessage({ type: "refresh-offline" }))
        .catch(() => undefined);
    }
    void sync();
    const timer = window.setInterval(() => void sync(), REFRESH_MS);
    const onChanged = () => void recount();
    window.addEventListener("online", sync);
    window.addEventListener(OFFLINE_CHANGED, onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", sync);
      window.removeEventListener(OFFLINE_CHANGED, onChanged);
    };
  }, [sync, recount]);

  // A record was opened: it joins the ones kept for offline reading.
  useEffect(() => {
    const ref = refFromLocation(pathname, open);
    if (!ref) return;
    let cancelled = false;
    void (async () => {
      const next = formatRecent(pushRecent(parseRecent(await read("recent")), ref));
      if (cancelled) return;
      await write("recent", next);
      if (navigator.onLine) await refreshSnapshot().catch(() => null);
    })();
    return () => {
      cancelled = true;
    };
  }, [pathname, open]);

  const total = counts.waiting + counts.attention;
  if (!total) return null;
  const Icon = counts.attention ? CloudOff : CloudUpload;
  const label = counts.attention
    ? `${counts.attention} saved offline ${counts.attention === 1 ? "needs" : "need"} a look`
    : `${counts.waiting} saved offline, waiting to send`;
  return (
    <Link
      href="/offline"
      aria-label={label}
      title={label}
      data-testid="offline-queue"
      className="bg-card relative grid size-11 place-items-center rounded-full"
    >
      <Icon className="size-[18px]" />
      <span className="bg-ink text-shell absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-xs font-semibold tabular-nums">
        {total}
      </span>
    </Link>
  );
}
