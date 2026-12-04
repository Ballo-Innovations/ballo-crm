"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import {
  getAccountHandoversAction,
  sendHandoverWelcomeAction,
  setDeliveryOwnerAction,
  setStepDoneAction,
  updateStepAction,
} from "@/modules/handover/actions";
import {
  HANDOVER_STATUS_LABEL,
  type AccountHandovers,
  type HandoverItemView,
  type HandoverView,
} from "@/modules/handover/types";
import { listComposerTemplatesAction, resolveTemplateAction } from "@/modules/templates/actions";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: AccountHandovers };

const field = "bg-soft h-9 rounded-full px-3 text-sm";

/**
 * Onboarding (E19-04), on the account drawer's Overview: each won deal's handover with its
 * progress, days since the win, the steps (tick off, owner, due date), what the deal brings
 * (requirements, files, contract) and a welcome message. Hidden when the account has none.
 */
export function HandoverPanel({ accountId }: { accountId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const latest = useRef(0);
  const router = useRouter();
  const headingId = useId();

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getAccountHandoversAction(accountId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState({ status: "error" });
  }, [accountId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  const changed = useCallback(async () => {
    await load();
    router.refresh();
  }, [load, router]);

  if (state.status === "loading") return <GhostRows count={2} />;
  if (state.status === "error") {
    return (
      <p className="text-danger text-sm" role="alert">
        The onboarding steps didn&apos;t load.{" "}
        <button type="button" className="underline" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  }
  const { handovers } = state.data;
  if (!handovers.length) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2" data-handovers>
      <h3 id={headingId} className="text-[15px] font-semibold">
        Onboarding
      </h3>
      {handovers.map((h) => (
        <HandoverCard key={h.id} h={h} view={state.data} onChanged={changed} />
      ))}
    </section>
  );
}

function HandoverCard({
  h,
  view,
  onChanged,
}: {
  h: HandoverView;
  view: AccountHandovers;
  onChanged: () => Promise<void>;
}) {
  const [pending, start] = useTransition();
  const pct = h.progress.total ? Math.round((h.progress.done / h.progress.total) * 100) : 0;
  return (
    <div
      className="bg-soft flex flex-col gap-3 rounded-2xl px-3.5 py-3"
      data-handover={h.dealName}
      data-handover-status={h.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/pipeline?open=${h.dealId}`}
          className="min-w-0 truncate text-sm font-semibold hover:underline"
        >
          {h.dealName}
        </Link>
        <Pill strong={h.status === "DONE"}>{HANDOVER_STATUS_LABEL[h.status]}</Pill>
        <span className="text-mute ml-auto text-xs" data-handover-days>
          {h.liveAt
            ? `Live ${h.daysSinceWin} ${h.daysSinceWin === 1 ? "day" : "days"} after the win`
            : `Won ${h.daysSinceWin} ${h.daysSinceWin === 1 ? "day" : "days"} ago`}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <span
          className="bg-card relative h-[10px] flex-1 rounded-full"
          role="progressbar"
          aria-label={`${h.dealName} onboarding`}
          aria-valuemin={0}
          aria-valuemax={h.progress.total}
          aria-valuenow={h.progress.done}
        >
          <span
            className="bg-ink absolute inset-y-0 left-0 rounded-full"
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className="text-xs font-semibold tabular-nums" data-handover-progress>
          {h.progress.done} of {h.progress.total} steps
        </span>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        Delivery owner
        <select
          className={field}
          value={h.deliveryOwnerId ?? ""}
          disabled={!view.canEdit || pending}
          onChange={(e) =>
            start(async () => {
              const res = await setDeliveryOwnerAction(h.id, e.target.value).catch(() => null);
              if (!res?.ok)
                notify.error(res?.error.message ?? "The owner didn't change. Try again.");
              else notify.success("Delivery owner changed");
              await onChanged();
            })
          }
        >
          {!h.deliveryOwnerId && <option value="">Nobody yet</option>}
          {view.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <ol className="flex flex-col gap-1.5" aria-label={`${h.dealName} steps`}>
        {h.items.map((i) => (
          <StepRow key={i.id} item={i} view={view} onChanged={onChanged} />
        ))}
      </ol>
      <div className="text-mute flex flex-wrap gap-x-3 gap-y-1 text-xs">
        <span>
          {h.requirements.length
            ? `${h.requirements.length} requirements from discovery`
            : "No discovery answers on the deal"}
        </span>
        <Link href={`/pipeline?open=${h.dealId}`} className="underline">
          {h.files} {h.files === 1 ? "file" : "files"} on the deal
        </Link>
        {h.contract ? (
          <Link href={`/contracts?open=${h.contract.id}`} className="underline">
            Contract: {h.contract.title}
          </Link>
        ) : (
          <span>No contract yet</span>
        )}
      </div>
      {h.requirements.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-semibold">Requirements</summary>
          <dl className="mt-1 flex flex-col gap-1">
            {h.requirements.map((r) => (
              <div key={r.question}>
                <dt className="font-semibold">{r.question}</dt>
                <dd>{r.answer}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {view.canEdit && <Welcome h={h} view={view} onChanged={onChanged} />}
    </div>
  );
}

function StepRow({
  item,
  view,
  onChanged,
}: {
  item: HandoverItemView;
  view: AccountHandovers;
  onChanged: () => Promise<void>;
}) {
  const fmt = useFormat();
  const [pending, start] = useTransition();
  const id = useId();
  const run = (
    work: () => Promise<{ ok: boolean; error?: { message: string } } | null>,
    done: string,
  ) =>
    start(async () => {
      const res = await work().catch(() => null);
      if (!res?.ok) notify.error(res?.error?.message ?? "The step didn't change. Try again.");
      else notify.success(done);
      await onChanged();
    });
  return (
    <li
      className={cn(
        "bg-card flex flex-wrap items-center gap-2 rounded-xl px-3 py-2",
        item.done && "opacity-70",
      )}
      data-step={item.label}
      data-step-overdue={item.overdue || undefined}
    >
      <input
        id={`${id}-done`}
        type="checkbox"
        className="size-4 accent-current"
        checked={item.done}
        disabled={!view.canEdit || pending}
        onChange={(e) => {
          const done = e.target.checked;
          run(() => setStepDoneAction(item.id, done), done ? "Step done" : "Step reopened");
        }}
      />
      <label
        htmlFor={`${id}-done`}
        className={cn("min-w-0 flex-1 text-sm", item.done && "line-through")}
      >
        {item.label}
      </label>
      {item.overdue && <Pill strong>Overdue</Pill>}
      {view.canEdit && !item.done ? (
        <>
          <select
            aria-label={`Owner of ${item.label}`}
            className="bg-soft h-8 rounded-full px-2 text-xs"
            value={item.ownerId ?? ""}
            disabled={pending}
            onChange={(e) => {
              const ownerId = e.target.value;
              run(
                () => updateStepAction(item.id, { ownerId, dueAt: item.dueAt?.slice(0, 10) ?? "" }),
                "Step owner changed",
              );
            }}
          >
            <option value="">Nobody</option>
            {view.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            aria-label={`Due date of ${item.label}`}
            className="bg-soft h-8 rounded-full px-2 text-xs"
            defaultValue={item.dueAt?.slice(0, 10) ?? ""}
            disabled={pending}
            onBlur={(e) => {
              const dueAt = e.target.value;
              if (dueAt === (item.dueAt?.slice(0, 10) ?? "")) return;
              run(
                () => updateStepAction(item.id, { ownerId: item.ownerId ?? "", dueAt }),
                "Due date changed",
              );
            }}
          />
        </>
      ) : (
        <span className="text-mute text-xs">
          {item.done
            ? `Done ${item.doneAt ? fmt.date(item.doneAt) : ""}`
            : [item.ownerName, item.dueAt && `due ${fmt.date(item.dueAt)}`]
                .filter(Boolean)
                .join(", ")}
        </span>
      )}
    </li>
  );
}

function Welcome({
  h,
  view,
  onChanged,
}: {
  h: HandoverView;
  view: AccountHandovers;
  onChanged: () => Promise<void>;
}) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [contactId, setContactId] = useState(view.contacts[0]?.id ?? "");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const id = useId();

  useEffect(() => {
    if (!open) return;
    void listComposerTemplatesAction({ channel: "SMS" }).then((res) => {
      if (res.ok) setTemplates(res.data.templates.map((t) => ({ id: t.id, name: t.name })));
    });
  }, [open]);

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <AppButton size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Send a welcome
        </AppButton>
        {h.welcomeSentAt && (
          <span className="text-mute" data-welcome-sent>
            Welcome sent {fmt.date(h.welcomeSentAt)}
          </span>
        )}
      </div>
    );
  }
  if (!view.contacts.length) {
    return (
      <p className="text-mute text-xs">
        Nobody at this account has a phone number yet. Add one on the Contacts tab to text a
        welcome.
      </p>
    );
  }
  return (
    <form
      aria-label="Welcome message"
      className="border-line flex flex-col gap-2 rounded-2xl border p-3 text-xs font-semibold"
      action={() =>
        start(async () => {
          const res = await sendHandoverWelcomeAction(h.id, contactId, message).catch(() => null);
          if (!res?.ok) {
            notify.error(res?.error.message ?? "The welcome wasn't sent. Try again.");
            return;
          }
          notify.success("Welcome sent");
          setOpen(false);
          await onChanged();
        })
      }
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          To
          <select
            className={field}
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
          >
            {view.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Template
          <select
            className={field}
            defaultValue=""
            onChange={(e) => {
              const templateId = e.target.value;
              if (!templateId) return;
              void resolveTemplateAction(templateId, { type: "contact", id: contactId }).then(
                (res) => {
                  if (res.ok) setMessage(res.data.body);
                  else notify.error(res.error.message);
                },
              );
            }}
          >
            <option value="">
              {templates.length ? "Pick a template" : "No SMS templates yet"}
            </option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label htmlFor={`${id}-msg`} className="flex flex-col gap-1">
        Message
      </label>
      <textarea
        id={`${id}-msg`}
        rows={3}
        maxLength={480}
        required
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        className="bg-soft rounded-2xl px-3 py-2 text-sm font-normal"
      />
      <div className="flex gap-2">
        <AppButton type="submit" size="sm" disabled={pending || !message.trim()}>
          {pending ? "Sending..." : "Send welcome"}
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
