"use client";

// E21-22: the log of data protection requests. A person asks for a copy of their data or to be
// erased; an admin logs it, sees the day it must be answered by, and closes it done or refused.

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  completeDataRequestAction,
  logDataRequestAction,
  refuseDataRequestAction,
} from "@/modules/privacy/actions";
import {
  OUTCOME_MAX,
  REQUEST_DAYS,
  REQUEST_KIND_LABEL,
  REQUEST_STATUS_LABEL,
  SUBJECT_MAX,
} from "@/modules/privacy/requests";
import type { DataRequestRow } from "@/modules/privacy/types";

const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-[50px] w-full rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

export function DataRequestsCard({
  requests,
  accounts,
}: {
  requests: DataRequestRow[] | "error";
  accounts: { id: string; name: string }[];
}) {
  const fmt = useFormat();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [adding, setAdding] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [closing, setClosing] = useState<{ row: DataRequestRow; refuse: boolean } | null>(null);
  const [outcome, setOutcome] = useState("");
  const [busy, start] = useTransition();
  const today = new Date().toISOString().slice(0, 10);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    start(async () => {
      const res = await logDataRequestAction(input).catch(() => null);
      if (res?.ok) {
        setErrors({});
        setAdding(false);
        notify.success(`Request logged. Answer it within ${REQUEST_DAYS} days.`);
        router.refresh();
        return;
      }
      const fields = res && !res.ok ? res.error.fields : undefined;
      setErrors(fields ?? {});
      if (fields) {
        const first = Object.keys(fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      }
      notify.error(
        (res && !res.ok && res.error.message) || "The request wasn't logged. Try again.",
      );
    });
  }

  function close() {
    if (!closing) return;
    const { row, refuse } = closing;
    start(async () => {
      const res = await (
        refuse
          ? refuseDataRequestAction(row.id, outcome)
          : completeDataRequestAction(row.id, outcome || undefined)
      ).catch(() => null);
      if (res?.ok) {
        setClosing(null);
        setOutcome("");
        notify.success(refuse ? "Request refused" : "Request closed as done");
        router.refresh();
      } else {
        notify.error((res && !res.ok && res.error.message) || "That didn't save. Try again.");
      }
    });
  }

  const erases = closing && !closing.refuse && closing.row.kind === "ERASE" && closing.row.account;

  return (
    <section
      aria-labelledby="dp-requests"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="dp-requests" className="text-lg font-semibold">
            Requests from people
          </h2>
          <p className="text-mute text-sm">
            {`When someone asks for a copy of their data or to be erased, log it here. It must be answered within ${REQUEST_DAYS} days.`}
          </p>
        </div>
        {!adding && (
          <AppButton icon={Plus} onClick={() => setAdding(true)}>
            Log a request
          </AppButton>
        )}
      </div>

      {adding && (
        <form
          ref={form}
          aria-label="Log a request"
          onSubmit={submit}
          noValidate
          className="bg-soft/50 border-line flex flex-col gap-1 rounded-3xl border p-4"
        >
          <div className="grid grid-cols-1 gap-x-3 md:grid-cols-2">
            <PillField
              name="subject"
              label="Who asked"
              maxLength={SUBJECT_MAX}
              error={errors.subject}
              autoFocus
            />
            <PillField
              name="receivedOn"
              type="date"
              label="Day it arrived"
              defaultValue={today}
              max={today}
              error={errors.receivedOn}
            />
            <label className="flex flex-col gap-1.5 pt-3">
              <span className="text-[13px] font-semibold">What they asked for</span>
              <select name="kind" defaultValue="EXPORT" className={SELECT_CLASS}>
                {(["EXPORT", "ERASE"] as const).map((k) => (
                  <option key={k} value={k}>
                    {REQUEST_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.accountId && "text-danger")}>
                Their record (optional)
              </span>
              <select name="accountId" defaultValue="" className={SELECT_CLASS}>
                <option value="">Not on a record, or not sure yet</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {errors.accountId && (
                <span className="text-danger pl-1 text-xs">{errors.accountId}</span>
              )}
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-4">
            <AppButton
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                setErrors({});
              }}
            >
              Cancel
            </AppButton>
            <AppButton type="submit" loading={busy}>
              Log request
            </AppButton>
          </div>
        </form>
      )}

      {requests === "error" ? (
        <p role="alert" className="text-danger text-sm">
          The requests didn&apos;t load. Reload the page to try again.
        </p>
      ) : requests.length === 0 ? (
        !adding && (
          <p className="text-mute bg-soft rounded-3xl px-4 py-6 text-center text-sm">
            No requests logged yet. When one arrives, log it so its due date is tracked.
          </p>
        )
      ) : (
        <ul aria-label="Data protection requests" className="flex flex-col gap-2">
          {requests.map((r) => (
            <li
              key={r.id}
              className="bg-soft flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-3"
            >
              <div className="min-w-0 text-sm">
                <p className="font-semibold">
                  {r.subject}
                  <span className="text-mute font-normal">{` · ${REQUEST_KIND_LABEL[r.kind]}`}</span>
                </p>
                <p className="text-mute">
                  {`Arrived ${fmt.day(r.receivedAt, { year: true })}`}
                  {r.account && ` · ${r.account.name}`}
                  {r.completedAt && ` · Closed ${fmt.day(r.completedAt, { year: true })}`}
                  {r.outcome && ` · ${r.outcome}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {r.status === "OPEN" ? (
                  <>
                    <Pill strong={r.state === "overdue" || r.state === "dueSoon"}>{r.due}</Pill>
                    <AppButton
                      size="sm"
                      icon={Check}
                      onClick={() => setClosing({ row: r, refuse: false })}
                    >
                      Done
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="tertiary"
                      icon={X}
                      onClick={() => setClosing({ row: r, refuse: true })}
                    >
                      Refuse
                    </AppButton>
                  </>
                ) : (
                  <Pill>{REQUEST_STATUS_LABEL[r.status]}</Pill>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!closing}
        onOpenChange={(o) => {
          if (!o) {
            setClosing(null);
            setOutcome("");
          }
        }}
        title={
          closing?.refuse
            ? `Refuse the request from ${closing.row.subject}?`
            : erases
              ? `Erase ${closing?.row.account?.name ?? "this record"} and close the request?`
              : `Close the request from ${closing?.row.subject ?? ""} as done?`
        }
        description={
          closing?.refuse
            ? "Nothing is exported or erased. Say why, in words that hold no personal details."
            : erases
              ? 'Every person on the record becomes "Erased" with no email, phone or title, its files are deleted and its mobile money numbers removed. Deals, contracts, invoices and payments stay. This cannot be undone.'
              : closing?.row.kind === "ERASE"
                ? "This request is not linked to a record, so nothing is erased here. Close it once you have erased the person's data below."
                : "Close it once you have sent the person their export."
        }
        actionLabel={
          closing?.refuse ? "Refuse request" : erases ? "Erase and close" : "Close as done"
        }
        destructive={!!closing?.refuse || !!erases}
        icon={closing?.refuse ? X : erases ? undefined : Check}
        busy={busy}
        actionDisabled={!!closing?.refuse && outcome.trim() === ""}
        onConfirm={close}
      >
        <PillField
          label={closing?.refuse ? "Why it is refused" : "What was done (optional)"}
          value={outcome}
          maxLength={OUTCOME_MAX}
          onChange={(e) => setOutcome(e.target.value)}
        />
      </ConfirmDialog>
    </section>
  );
}
