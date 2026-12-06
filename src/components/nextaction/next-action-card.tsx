"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import {
  acceptNextActionAction,
  dismissNextActionAction,
  getNextActionAction,
} from "@/modules/nextaction/actions";
import type { NextActionView } from "@/modules/nextaction/queries";
import type { SubjectType } from "@/modules/nextaction/service";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; action: NextActionView | null };

/**
 * E21-06: the record's one next best action, with its reason. Accepting files the task or opens
 * the drafted message; dismissing puts it aside for this person, and the next one shows.
 * Loads by itself, so a drawer only has to place it. Shows nothing when nothing applies.
 */
export function NextActionCard({ type, id }: { type: SubjectType; id: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [draft, setDraft] = useState("");
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const res = await getNextActionAction({ type, id }).catch(() => null);
    if (res?.ok) {
      setState({ status: "ready", action: res.data });
      setDraft(res.data?.accept.kind === "message" ? res.data.accept.draft : "");
    } else setState({ status: "error" });
  }, [type, id]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  if (state.status === "loading") {
    return (
      <div
        aria-busy
        aria-label="Loading the next best action"
        className="bg-soft h-24 animate-pulse rounded-2xl"
      />
    );
  }
  if (state.status === "error") {
    return (
      <p className="text-mute text-sm" role="status">
        The next best action didn&apos;t load.{" "}
        <button type="button" className="font-semibold underline" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  }
  const a = state.action;
  if (!a) return null;

  const subject = { type, id, rule: a.rule };
  const dismiss = () =>
    start(async () => {
      const res = await dismissNextActionAction(subject);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Suggestion dismissed");
      await load();
    });
  const acceptTask = () =>
    start(async () => {
      const res = await acceptNextActionAction(subject);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Task added for tomorrow");
      window.dispatchEvent(new Event("ballo:tasks-changed"));
      router.refresh();
      await load();
    });
  const copy = () =>
    start(async () => {
      await navigator.clipboard?.writeText(draft).catch(() => {});
      notify.success("Message copied");
    });

  const btn =
    "border-line hover:bg-soft inline-flex h-9 items-center rounded-full border px-3.5 text-sm font-semibold disabled:opacity-50";
  const primary =
    "bg-signal text-signal-fg inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold hover:opacity-90 disabled:opacity-50";
  const body = encodeURIComponent(draft);

  return (
    <section
      aria-labelledby={`nba-${id}`}
      data-testid="next-action"
      className="border-line flex flex-col gap-3 rounded-2xl border p-4"
    >
      <div>
        <p className="text-mute text-xs font-semibold tracking-wide uppercase">Next best action</p>
        <h3 id={`nba-${id}`} className="mt-1 text-base font-semibold">
          {a.title}
        </h3>
        <p className="text-mute text-sm">{a.reason}</p>
      </div>
      {a.accept.kind === "message" && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-mute text-xs">Drafted message, edit before sending</span>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            maxLength={1000}
            className="border-line bg-card rounded-xl border p-2.5 text-sm"
          />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {a.accept.kind === "task" ? (
          <button type="button" className={primary} disabled={pending} onClick={acceptTask}>
            Add task: {a.accept.title}
          </button>
        ) : (
          <>
            {a.to.phone && (
              <a className={primary} href={`sms:${a.to.phone}?body=${body}`}>
                Send as text
              </a>
            )}
            {a.to.email && (
              <a className={a.to.phone ? btn : primary} href={`mailto:${a.to.email}?body=${body}`}>
                Send as email
              </a>
            )}
            <button type="button" className={btn} disabled={pending || !draft} onClick={copy}>
              Copy
            </button>
          </>
        )}
        <button type="button" className={btn} disabled={pending} onClick={dismiss}>
          Dismiss
        </button>
      </div>
    </section>
  );
}
