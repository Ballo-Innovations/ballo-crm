"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState, GhostRows } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { createCaseAction, listCasesAction, moveCaseAction } from "@/modules/cases/actions";
import { nextStatuses } from "@/modules/cases/service";
import {
  CASE_STATUS_LABEL,
  SEVERITIES,
  SEVERITY_LABEL,
  type CaseRow,
  type CasesView,
} from "@/modules/cases/types";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; data: CasesView };

const field = "bg-soft h-10 w-full rounded-full px-3 text-sm";
const MOVE_LABEL = { OPEN: "Reopen", PENDING: "Mark pending", RESOLVED: "Resolve" } as const;

/**
 * The account drawer's Cases tab (E19-05): log a case (subject, severity, contact, owner) and
 * move it Open, Pending, Resolved. Open cases come first, most severe first.
 */
export function CasesTab({ accountId }: { accountId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [adding, setAdding] = useState(false);
  const latest = useRef(0);
  const router = useRouter();

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await listCasesAction(accountId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState({ status: "error" });
  }, [accountId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  // The header's counts and the recommendation cards come from the page.
  const changed = useCallback(async () => {
    await load();
    router.refresh();
  }, [load, router]);

  if (state.status === "loading") return <GhostRows count={3} />;
  if (state.status === "error") {
    return (
      <ErrorState
        title="The cases didn't load"
        text="Something went wrong on our side. Try again in a moment."
        onRetry={() => {
          setState({ status: "loading" });
          void load();
        }}
      />
    );
  }
  const { rows, canEdit } = state.data;
  return (
    <div className="flex flex-col gap-3" data-cases>
      {canEdit && !adding && (
        <div>
          <AppButton size="sm" icon={Plus} onClick={() => setAdding(true)}>
            Log a case
          </AppButton>
        </div>
      )}
      {adding && (
        <NewCaseForm
          accountId={accountId}
          view={state.data}
          onDone={async (saved) => {
            setAdding(false);
            if (saved) await changed();
          }}
        />
      )}
      {rows.length === 0 ? (
        <p className="bg-soft rounded-2xl px-4 py-6 text-center text-sm" data-cases-empty>
          No support cases on this account.
          {canEdit ? " Log one when the customer reports a problem." : ""}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((c) => (
            <CaseItem key={c.id} row={c} canEdit={canEdit} onChanged={changed} />
          ))}
        </ul>
      )}
    </div>
  );
}

function CaseItem({
  row,
  canEdit,
  onChanged,
}: {
  row: CaseRow;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const fmt = useFormat();
  const [pending, start] = useTransition();
  const severe = row.severity === "HIGH" || row.severity === "CRITICAL";
  function move(status: keyof typeof MOVE_LABEL) {
    start(async () => {
      const res = await moveCaseAction(row.id, status).catch(() => null);
      if (!res?.ok) {
        notify.error(res?.error.message ?? "The case didn't change. Try again.");
        return;
      }
      notify.success(`Case ${CASE_STATUS_LABEL[status].toLowerCase()}`);
      await onChanged();
    });
  }
  return (
    <li
      className="bg-soft flex flex-col gap-2 rounded-2xl px-3.5 py-3"
      data-case={row.subject}
      data-case-status={row.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Pill strong={severe && row.status !== "RESOLVED"}>{SEVERITY_LABEL[row.severity]}</Pill>
        <Pill>{CASE_STATUS_LABEL[row.status]}</Pill>
        <span className="text-mute ml-auto text-xs">
          Opened {fmt.date(row.openedAt)}
          {row.resolvedAt ? `, resolved ${fmt.date(row.resolvedAt)}` : ""}
        </span>
      </div>
      <p className="text-sm font-semibold">{row.subject}</p>
      {row.body && <p className="text-mute text-sm whitespace-pre-line">{row.body}</p>}
      <p className="text-mute text-xs">
        {[
          row.contactName && `From ${row.contactName}`,
          row.ownerName && `Owner ${row.ownerName}`,
          row.source !== "manual" && `Sent by ${row.source}`,
        ]
          .filter(Boolean)
          .join(" · ") || "No contact or owner"}
      </p>
      {canEdit && (
        <div className="flex flex-wrap gap-1.5">
          {nextStatuses(row.status).map((s) => (
            <AppButton
              key={s}
              size="sm"
              variant={s === "RESOLVED" ? "primary" : "secondary"}
              disabled={pending}
              onClick={() => move(s)}
              aria-label={`${MOVE_LABEL[s]}: ${row.subject}`}
            >
              {MOVE_LABEL[s]}
            </AppButton>
          ))}
        </div>
      )}
    </li>
  );
}

function NewCaseForm({
  accountId,
  view,
  onDone,
}: {
  accountId: string;
  view: CasesView;
  onDone: (saved: boolean) => Promise<void>;
}) {
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const id = useId();
  function submit(form: FormData) {
    const input = Object.fromEntries(
      [...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]),
    );
    start(async () => {
      const res = await createCaseAction(accountId, input).catch(() => null);
      if (!res?.ok) {
        setErrors(res?.error.fields ?? {});
        notify.error(res?.error.message ?? "The case wasn't saved. Try again.");
        return;
      }
      notify.success("Case logged");
      await onDone(true);
    });
  }
  const err = (k: string) =>
    errors[k] ? (
      <span id={`${id}-${k}-err`} className="text-danger text-xs font-normal" role="alert">
        {errors[k]}
      </span>
    ) : null;
  return (
    <form
      action={submit}
      aria-label="New case"
      className="border-line flex flex-col gap-2.5 rounded-2xl border p-3.5 text-[13px] font-semibold"
    >
      <label className="flex flex-col gap-1">
        Subject
        <input
          name="subject"
          required
          maxLength={200}
          className={field}
          aria-invalid={Boolean(errors.subject)}
          aria-describedby={errors.subject ? `${id}-subject-err` : undefined}
        />
        {err("subject")}
      </label>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          Severity
          <select name="severity" defaultValue="MEDIUM" className={field}>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {SEVERITY_LABEL[s]}
              </option>
            ))}
          </select>
          {err("severity")}
        </label>
        <label className="flex flex-col gap-1">
          Contact
          <select name="contactId" defaultValue="" className={field}>
            <option value="">Nobody named</option>
            {view.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {err("contactId")}
        </label>
        <label className="flex flex-col gap-1">
          Owner
          <select name="ownerId" defaultValue="" className={field}>
            <option value="">Me</option>
            {view.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {err("ownerId")}
        </label>
      </div>
      <label className="flex flex-col gap-1">
        Details (optional)
        <textarea
          name="body"
          rows={3}
          maxLength={4000}
          className="bg-soft rounded-2xl px-3 py-2 text-sm font-normal"
        />
      </label>
      <div className="flex gap-2">
        <AppButton type="submit" size="sm" disabled={pending}>
          {pending ? "Saving..." : "Save case"}
        </AppButton>
        <AppButton
          type="button"
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() => void onDone(false)}
        >
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
