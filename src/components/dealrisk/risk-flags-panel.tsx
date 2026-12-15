"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { GhostRows } from "@/components/shared/page-states";
import { dealRiskFlagsAction, dismissRiskFlagAction } from "@/modules/dealrisk/actions";
import type { DealRiskView, RiskFlagRow } from "@/modules/dealrisk/types";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; data: DealRiskView };

/**
 * Risk flags on a deal (E16-06): what the rules noticed in its confirmed call and meeting
 * summaries, each with the words that caused it. A flag is dismissed with a reason. Flags are
 * advice: they do not change the deal's score.
 */
export function RiskFlagsPanel({ opportunityId }: { opportunityId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const latest = useRef(0);
  const headingId = useId();

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await dealRiskFlagsAction(opportunityId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [opportunityId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
    // Confirming a summary or adding a task can raise or clear a flag.
    const again = () => void load();
    window.addEventListener("ballo:tasks-changed", again);
    return () => window.removeEventListener("ballo:tasks-changed", again);
  }, [load]);

  const flags = state.status === "ready" ? state.data.flags : [];
  const open = flags.filter((f) => !f.dismissed);
  const dismissed = flags.filter((f) => f.dismissed);

  return (
    <section aria-labelledby={headingId} data-testid="risk-flags" className="flex flex-col gap-2">
      <h3 id={headingId} className="text-[15px] font-semibold">
        Risk flags{open.length > 0 ? ` (${open.length})` : ""}
      </h3>
      {state.status === "loading" && <GhostRows count={1} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Risk flags didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {state.status === "ready" && open.length === 0 && (
        <p className="text-mute text-sm">
          No open risk flags. They come from the call and meeting summaries you confirm, and they
          never change the score.
        </p>
      )}
      {state.status === "ready" && open.length > 0 && (
        <ul className="flex flex-col gap-2">
          {open.map((f) => (
            <li key={f.id}>
              <FlagCard
                flag={f}
                canDismiss={state.data.canDismiss}
                onDismissed={() => void load()}
              />
            </li>
          ))}
        </ul>
      )}
      {dismissed.length > 0 && (
        <details>
          <summary className="text-mute cursor-pointer text-sm">
            {dismissed.length} dismissed
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {dismissed.map((f) => (
              <li key={f.id}>
                <DismissedFlag flag={f} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Quote({ text }: { text: string }) {
  return (
    <blockquote
      data-testid="risk-source"
      className="bg-soft rounded-xl px-3 py-2 text-xs whitespace-pre-line"
    >
      <span className="text-mute block text-[11px]">What was said</span>
      {text}
    </blockquote>
  );
}

function FlagCard({
  flag,
  canDismiss,
  onDismissed,
}: {
  flag: RiskFlagRow;
  canDismiss: boolean;
  onDismissed: () => void;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const reasonId = useId();

  const dismiss = () => {
    if (reason.trim().length < 3) return setProblem("Say why this flag does not apply.");
    start(async () => {
      setProblem(null);
      const res = await dismissRiskFlagAction({ id: flag.id, reason });
      if (!res.ok) return void setProblem(res.error.fields?.reason ?? res.error.message);
      notify.success("Flag dismissed");
      router.refresh();
      onDismissed();
    });
  };

  return (
    <div className="border-line flex flex-col gap-2 rounded-2xl border p-3">
      <div className="flex items-start gap-2">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium">{flag.label}</span>
          <span className="text-mute text-sm">{flag.body}</span>
        </div>
      </div>
      {flag.quote && <Quote text={flag.quote} />}
      {canDismiss && !asking && (
        <div>
          <AppButton variant="tertiary" size="sm" onClick={() => setAsking(true)}>
            Dismiss
          </AppButton>
        </div>
      )}
      {asking && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm" htmlFor={reasonId}>
            <span className="text-mute text-xs">Why does this not apply?</span>
            <input
              id={reasonId}
              value={reason}
              maxLength={200}
              autoFocus
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") dismiss();
              }}
              placeholder="The finance director joins the next call"
              aria-invalid={problem ? true : undefined}
              className="border-line bg-card focus:border-ink w-full rounded-xl border px-3 py-2 text-sm outline-none"
            />
          </label>
          {problem && (
            <p role="alert" className="text-danger text-sm">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <AppButton variant="secondary" size="sm" onClick={dismiss} loading={busy}>
              Dismiss flag
            </AppButton>
            <AppButton
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setAsking(false);
                setProblem(null);
              }}
            >
              Cancel
            </AppButton>
          </div>
        </div>
      )}
    </div>
  );
}

function DismissedFlag({ flag }: { flag: RiskFlagRow }) {
  const fmt = useFormat();
  return (
    <div className="bg-soft flex flex-col gap-1 rounded-2xl p-3 text-sm">
      <span className="font-medium">{flag.label}</span>
      <span className="text-mute">{flag.body}</span>
      <span>
        Dismissed{flag.dismissedBy ? ` by ${flag.dismissedBy}` : ""}
        {flag.dismissedAt ? ` on ${fmt.date(flag.dismissedAt)}` : ""}: {flag.dismissedReason}
      </span>
    </div>
  );
}
