"use client";

import { useCallback, useEffect, useState } from "react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getResponseTimesAction, saveResponseTimeAction } from "@/modules/inbox/actions";
import { durationLabel } from "@/modules/inbox/service";
import type { ResponseTimes } from "@/modules/inbox/types";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: ResponseTimes };

const field =
  "bg-soft focus:border-ink h-10 rounded-full border-[1.5px] border-transparent px-3.5 text-sm outline-none";

/**
 * Response times (E14-09): for a date range, each rep's median time to answer a customer's
 * first message and any message. Admins also set the response time that marks a wait overdue.
 */
export function ResponseTimesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [minutes, setMinutes] = useState("");
  const [minutesError, setMinutesError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (range: { from?: string; to?: string }) => {
    setState({ status: "loading" });
    const r = await getResponseTimesAction(range);
    if (!r.ok) {
      setState({ status: "error", message: r.error.message });
      return;
    }
    setState({ status: "ready", data: r.data });
    setFrom(r.data.fromDay);
    setTo(r.data.toDay);
    setMinutes(String(r.data.responseMinutes));
  }, []);

  useEffect(() => {
    if (open) void load({});
  }, [open, load]);

  async function saveTarget() {
    setMinutesError(null);
    setSaving(true);
    const r = await saveResponseTimeAction({ minutes });
    setSaving(false);
    if (r.ok) {
      notify.success("Response time saved");
      void load({ from, to });
    } else {
      setMinutesError(r.error.fields?.minutes ?? r.error.message);
    }
  }

  const data = state.status === "ready" ? state.data : null;
  const show = (ms: number | null) => (ms === null ? "No replies" : durationLabel(ms));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card text-ink max-h-[calc(100dvh-32px)] w-[min(640px,calc(100vw-24px))] max-w-none gap-0 overflow-y-auto rounded-[28px] border-0 p-6 sm:max-w-none">
        <DialogTitle className="text-xl font-semibold">Response times</DialogTitle>
        <DialogDescription className="text-mute mt-1 text-sm">
          How quickly each person answers customers. The median is the middle value: half the
          replies were faster.
        </DialogDescription>

        <form
          className="mt-5 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void load({ from, to });
          }}
        >
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
            From
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
            To
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
              className={field}
            />
          </label>
          <AppButton type="submit" variant="secondary" disabled={state.status === "loading"}>
            Show
          </AppButton>
        </form>

        <div className="mt-5 min-h-[120px]">
          {state.status === "loading" && (
            <div role="status" aria-label="Loading response times" className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="bg-soft h-11 animate-pulse rounded-2xl" />
              ))}
            </div>
          )}
          {state.status === "error" && (
            <div role="alert" className="flex flex-col items-start gap-3">
              <p className="text-sm font-semibold">{state.message}</p>
              <AppButton variant="secondary" onClick={() => void load({ from, to })}>
                Retry
              </AppButton>
            </div>
          )}
          {data && data.rows.length === 0 && (
            <p className="text-mute text-sm">
              Nobody answered a customer message that arrived between these dates.
            </p>
          )}
          {data && data.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-left text-sm">
                <thead>
                  <tr className="text-mute text-xs">
                    <th scope="col" className="py-2 pr-3 font-semibold">
                      Person
                    </th>
                    <th scope="col" className="py-2 pr-3 font-semibold">
                      First response
                    </th>
                    <th scope="col" className="py-2 pr-3 font-semibold">
                      Reply time
                    </th>
                    <th scope="col" className="py-2 text-right font-semibold">
                      Replies
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.repId} className="border-line border-t" data-rep={r.repId}>
                      <th scope="row" className="py-2.5 pr-3 font-semibold">
                        {r.name}
                      </th>
                      <td className="py-2.5 pr-3 tabular-nums">{show(r.firstMedianMs)}</td>
                      <td className="py-2.5 pr-3 tabular-nums">{show(r.replyMedianMs)}</td>
                      <td className="py-2.5 text-right tabular-nums">{r.replies}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {data && (
          <div className="border-line mt-5 border-t pt-5">
            {data.canEditTarget ? (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveTarget();
                }}
                noValidate
              >
                <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
                  Answer customers within (minutes)
                  <input
                    type="number"
                    inputMode="numeric"
                    min={5}
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                    aria-invalid={minutesError ? true : undefined}
                    aria-describedby="response-minutes-help"
                    className={`${field} w-[140px]`}
                  />
                </label>
                <AppButton type="submit" variant="primary" disabled={saving}>
                  {saving ? "Saving" : "Save"}
                </AppButton>
                <p
                  id="response-minutes-help"
                  role={minutesError ? "alert" : undefined}
                  className={
                    minutesError ? "text-danger w-full text-[13px]" : "text-mute w-full text-[13px]"
                  }
                >
                  {minutesError ??
                    "A conversation shows as overdue once the customer has waited longer than this."}
                </p>
              </form>
            ) : (
              <p className="text-mute text-[13px]">
                A conversation shows as overdue after {data.responseMinutes} minutes without a
                reply. An admin can change this.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
