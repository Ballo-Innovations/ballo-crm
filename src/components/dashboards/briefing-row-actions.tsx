"use client";

import { useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import { followUpTaskAction, snoozeBriefingItemAction } from "@/modules/briefing/actions";

/**
 * E21-05: one tap from the briefing. Call or text the person, file a follow-up task for
 * tomorrow, or snooze them for a day or a week.
 */
export function BriefingRowActions({
  itemKey,
  name,
  phone,
  task,
}: {
  itemKey: string;
  name: string;
  phone: string | null;
  task: { type: string; id: string };
}) {
  const [pending, start] = useTransition();
  const [filed, setFiled] = useState(false);
  const btn =
    "border-line hover:bg-soft inline-flex h-8 items-center rounded-full border px-3 text-xs font-semibold disabled:opacity-50";

  const fileTask = () =>
    start(async () => {
      const res = await followUpTaskAction({ ...task, name });
      if (res.ok) {
        setFiled(true);
        notify.success("Task added for tomorrow");
      } else notify.error(res.error.message);
    });
  const snooze = (period: "day" | "week") =>
    start(async () => {
      const res = await snoozeBriefingItemAction({ itemKey, for: period });
      if (res.ok) notify.success(`Snoozed for a ${period}`);
      else notify.error(res.error.message);
    });

  return (
    <div className="flex flex-wrap gap-1.5" data-testid="briefing-actions">
      {phone && (
        <>
          <a href={`tel:${phone}`} className={btn} aria-label={`Call ${name}`}>
            Call
          </a>
          <a href={`sms:${phone}`} className={btn} aria-label={`Text ${name}`}>
            Text
          </a>
        </>
      )}
      <button
        type="button"
        className={btn}
        disabled={pending || filed}
        onClick={fileTask}
        aria-label={`Add a follow-up task for ${name}`}
      >
        {filed ? "Task added" : "Task"}
      </button>
      <button
        type="button"
        className={btn}
        disabled={pending}
        onClick={() => snooze("day")}
        aria-label={`Snooze ${name} for a day`}
      >
        Snooze a day
      </button>
      <button
        type="button"
        className={btn}
        disabled={pending}
        onClick={() => snooze("week")}
        aria-label={`Snooze ${name} for a week`}
      >
        A week
      </button>
    </div>
  );
}
