"use client";

import { useState, useTransition } from "react";
import { Clock3 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import {
  assignThreadAction,
  claimThreadAction,
  setThreadClosedAction,
} from "@/modules/inbox/actions";
import { STATUS_LABEL, durationLabel } from "@/modules/inbox/service";
import type { ThreadInbox } from "@/modules/inbox/types";

/** "Waiting 12 min", and in the alert style once past the organisation's response time. */
export function WaitChip({
  since,
  overdue,
  now,
  short = false,
}: {
  since: Date;
  overdue: boolean;
  now: Date;
  short?: boolean;
}) {
  const waited = durationLabel(now.getTime() - new Date(since).getTime());
  return (
    <span
      data-overdue={overdue || undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        overdue ? "bg-danger/10 text-danger" : "bg-soft text-ink",
      )}
    >
      <Clock3 aria-hidden className="size-3" />
      {overdue ? "Overdue, " : short ? "" : "Waiting "}
      {waited}
    </span>
  );
}

/**
 * The inbox's line under a conversation's header (E14-09, E21-11): its status, who has it, how
 * long the customer has waited, and the ways to take it, give it away, close or reopen it.
 */
export function InboxBar({
  inbox,
  now,
  onChanged,
}: {
  inbox: ThreadInbox;
  now: Date;
  onChanged: () => void;
}) {
  const [pending, start] = useTransition();
  const [picked, setPicked] = useState<string | null>(null);

  const run = (
    work: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>,
    done: string,
  ) =>
    start(async () => {
      const r = await work();
      if (r.ok) notify.success(done);
      else notify.error(r.error.message);
      setPicked(null);
      onChanged();
    });

  const assigneeId = picked ?? inbox.assignee?.id ?? "";
  const closed = inbox.status === "CLOSED";

  return (
    <div
      data-testid="inbox-bar"
      className="border-line flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 md:px-5"
    >
      <span
        data-status={inbox.status}
        className={cn(
          "rounded-full px-2.5 py-1 text-xs font-semibold",
          inbox.status === "OPEN" ? "bg-ink text-shell" : "bg-soft text-ink",
        )}
      >
        {STATUS_LABEL[inbox.status]}
      </span>
      {inbox.waitingSince && (
        <WaitChip since={inbox.waitingSince} overdue={inbox.overdue} now={now} />
      )}

      {inbox.canAssign ? (
        <label className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="text-mute shrink-0">Owner</span>
          <select
            value={assigneeId}
            disabled={pending}
            aria-label="Conversation owner"
            onChange={(e) => {
              const next = e.target.value || null;
              setPicked(e.target.value);
              const name = inbox.people.find((p) => p.id === next)?.name;
              run(
                () => assignThreadAction(inbox.contactId, next),
                next ? `Given to ${name ?? "them"}` : "Back in Unassigned",
              );
            }}
            className="bg-soft focus:border-ink h-9 max-w-[200px] min-w-0 rounded-full border-[1.5px] border-transparent px-3 text-[13px] font-semibold outline-none"
          >
            <option value="">Unassigned</option>
            {inbox.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="text-[13px]">
          <span className="text-mute">Owner </span>
          <span className="font-semibold">{inbox.assignee?.name ?? "Unassigned"}</span>
        </span>
      )}

      <span className="ml-auto flex flex-wrap items-center gap-2">
        {inbox.canClaim && !inbox.canAssign && (
          <AppButton
            variant="primary"
            size="sm"
            disabled={pending}
            onClick={() => run(() => claimThreadAction(inbox.contactId), "It's yours")}
          >
            Claim
          </AppButton>
        )}
        {inbox.canRelease && !inbox.canAssign && (
          <AppButton
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() =>
              run(() => assignThreadAction(inbox.contactId, null), "Back in Unassigned")
            }
          >
            Unassign
          </AppButton>
        )}
        {inbox.canClose && (
          <AppButton
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() =>
              run(
                () => setThreadClosedAction(inbox.contactId, !closed),
                closed ? "Reopened" : "Closed",
              )
            }
          >
            {closed ? "Reopen" : "Close"}
          </AppButton>
        )}
      </span>
    </div>
  );
}
