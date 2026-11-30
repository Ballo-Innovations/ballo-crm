"use client";

import { useRef, useState, useTransition } from "react";
import { Trophy, XCircle } from "lucide-react";

import { CommitteeEditor } from "@/components/abm/committee-map";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { formatDate, formatRelative } from "@/lib/dates";
import { formatZMW, formatZMWCompact } from "@/lib/money";
import { cn } from "@/lib/utils";
import { groupTimeline } from "@/modules/accounts/service";
import { EVENT_TYPE_LABEL } from "@/modules/accounts/types";
import {
  createOpportunityAction,
  logActivityAction,
  updateOpportunityAction,
} from "@/modules/pipeline/actions";
import type { CommitteeView } from "@/modules/abm/types";
import { closeDateLabel, missingCommitteeRoles } from "@/modules/pipeline/service";
import {
  ACTIVITY_TYPES,
  COMMITTEE_ROLE_LABEL,
  OPEN_STAGES,
  STAGE_LABEL,
  type OpenStage,
  type OpportunityDetail,
} from "@/modules/pipeline/types";

import type { Stage } from "@prisma/client";

const FIX_TOAST = "deal-form-errors";

/** The opportunity drawer's body (E1-05): summary and actions, committee, activity; or the form. */
export function OpportunityDrawerBody({
  openId,
  deal,
  preset,
  accounts,
  canCreate,
  canEdit,
  committee = null,
  onMove,
  onCloseDeal,
  onSaved,
  onCancel,
  onRetry,
}: {
  openId: string;
  deal: OpportunityDetail | "error" | null;
  preset: OpenStage;
  accounts: { id: string; name: string }[];
  canCreate: boolean;
  canEdit: boolean;
  /** The buying committee map and editor (E3-02); without it the drawer lists the committee. */
  committee?: CommitteeView | null;
  onMove: (stage: Stage) => void;
  onCloseDeal: (stage: "CLOSED_WON" | "CLOSED_LOST") => void;
  onSaved: (id: string) => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const [editing, setEditing] = useState(false);

  if (openId === "new") {
    return canCreate ? (
      <DealForm
        deal={null}
        preset={preset}
        accounts={accounts}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    ) : (
      <EmptyState
        title="Read only"
        text="Your role can view deals but not add them."
        actions={null}
      />
    );
  }
  if (deal === "error") {
    return (
      <ErrorState title="This deal didn't load" text="Try again in a moment." onRetry={onRetry} />
    );
  }
  if (!deal) {
    return (
      <EmptyState
        title="Deal not available"
        text="It may have been removed, or it belongs to another team."
        actions={null}
      />
    );
  }
  if (editing) {
    return (
      <DealForm
        key={deal.id}
        deal={deal}
        preset={preset}
        accounts={accounts}
        onSaved={() => setEditing(false)}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <DealSummary
      deal={deal}
      committee={committee?.opportunityId === deal.id ? committee : null}
      canEdit={canEdit}
      onEdit={() => setEditing(true)}
      onMove={onMove}
      onCloseDeal={onCloseDeal}
    />
  );
}

function DealSummary({
  deal,
  committee,
  canEdit,
  onEdit,
  onMove,
  onCloseDeal,
}: {
  deal: OpportunityDetail;
  committee: CommitteeView | null;
  canEdit: boolean;
  onEdit: () => void;
  onMove: (stage: Stage) => void;
  onCloseDeal: (stage: "CLOSED_WON" | "CLOSED_LOST") => void;
}) {
  const [logging, setLogging] = useState(false);
  const open = (OPEN_STAGES as readonly Stage[]).includes(deal.stage);
  const missing = missingCommitteeRoles(deal.committee);
  const facts: [string, React.ReactNode][] = [
    ["Weighted", formatZMWCompact(deal.weightedValue)],
    [
      "Expected close",
      `${formatDate(deal.closeDate, { year: true })} · ${open ? closeDateLabel(deal.closeDate) : STAGE_LABEL[deal.stage]}`,
    ],
    ["Owner", deal.owner],
    ["Products", deal.productCodes.length ? deal.productCodes.join(", ") : null],
    ["Budget", deal.budgetConfirmed ? "Confirmed" : "Not confirmed"],
    ["Competitor", deal.competitorPresent ? "Present" : "None known"],
    ["Lost because", deal.lostReason],
    ["Last activity", formatRelative(deal.lastActivityAt)],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-mute text-xs">Annual value</p>
          <p
            data-testid="deal-amount"
            className="text-[26px] font-bold tracking-tight tabular-nums"
          >
            {formatZMW(deal.amount)}
          </p>
        </div>
        {deal.score > 0 ? (
          <GradeBadge grade={deal.grade} score={deal.score} />
        ) : (
          <Pill>Not scored yet</Pill>
        )}
      </div>

      {open ? (
        <div
          role="radiogroup"
          aria-label="Stage"
          className="bg-soft grid grid-cols-4 gap-1 rounded-full p-1"
        >
          {OPEN_STAGES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={deal.stage === s}
              disabled={!canEdit}
              onClick={() => deal.stage !== s && onMove(s)}
              className={cn(
                "rounded-full px-1 py-2 text-xs font-semibold transition-colors disabled:cursor-default",
                deal.stage === s ? "bg-ink text-shell" : "text-mute hover:text-ink",
              )}
            >
              {STAGE_LABEL[s]}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <Pill strong>{STAGE_LABEL[deal.stage]}</Pill>
          {canEdit && (
            <AppButton variant="secondary" onClick={() => onMove("NEGOTIATE")}>
              Reopen
            </AppButton>
          )}
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <AppButton variant="secondary" size="sm" onClick={onEdit}>
            Edit deal
          </AppButton>
          {open && (
            <>
              <AppButton
                variant="secondary"
                icon={Trophy}
                onClick={() => onCloseDeal("CLOSED_WON")}
              >
                Mark as won
              </AppButton>
              <AppButton
                variant="destructive"
                size="sm"
                icon={XCircle}
                onClick={() => onCloseDeal("CLOSED_LOST")}
              >
                Mark as lost
              </AppButton>
            </>
          )}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div
              key={k}
              className={cn(k === "Expected close" || k === "Lost because" ? "col-span-2" : "")}
            >
              <dt className="text-mute text-xs">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>

      <section aria-labelledby="committee-h" className="flex flex-col gap-2">
        <h3 id="committee-h" className="text-[15px] font-semibold">
          Buying committee
        </h3>
        {committee ? (
          <CommitteeEditor committee={committee} />
        ) : deal.committee.length ? (
          <ul className="flex flex-col gap-1">
            {deal.committee.map((m) => (
              <li
                key={m.id}
                className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{m.name}</span>
                  {m.title && <span className="text-mute block truncate text-xs">{m.title}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <Pill>{COMMITTEE_ROLE_LABEL[m.role]}</Pill>
                  {m.engaged && <Pill strong>Engaged</Pill>}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-mute text-sm">No one on the buying committee yet.</p>
        )}
        {!committee && missing.length > 0 && (
          <p className="text-mute text-xs">
            Missing: {missing.map((r) => COMMITTEE_ROLE_LABEL[r]).join(", ")}
          </p>
        )}
      </section>

      <section aria-labelledby="activity-h" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id="activity-h" className="text-[15px] font-semibold">
            Activity
          </h3>
          {canEdit && !logging && (
            <AppButton variant="tertiary" size="sm" onClick={() => setLogging(true)}>
              Log activity
            </AppButton>
          )}
        </div>
        {logging && (
          <ActivityForm
            dealId={deal.id}
            contacts={deal.contacts}
            onDone={() => setLogging(false)}
          />
        )}
        {deal.events.length ? (
          groupTimeline(deal.events).map((g) => (
            <div key={g.label} className="flex flex-col gap-1">
              <h4 className="text-mute text-xs font-semibold">{g.label}</h4>
              <ul className="flex flex-col gap-1">
                {g.items.map((e) => (
                  <li key={e.id} className="flex items-start justify-between gap-3 py-1">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{e.title}</span>
                      <span className="text-mute block text-xs">
                        {[EVENT_TYPE_LABEL[e.type], e.contact, e.createdBy && `by ${e.createdBy}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="text-mute shrink-0 text-xs">
                      {formatRelative(e.occurredAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        ) : (
          <p className="text-mute text-sm">No activity on this deal yet.</p>
        )}
      </section>
    </div>
  );
}

const kwacha = (ngwee: number) =>
  (ngwee / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });

function DealForm({
  deal,
  preset,
  accounts,
  onSaved,
  onCancel,
}: {
  deal: OpportunityDetail | null;
  preset: OpenStage;
  accounts: { id: string; name: string }[];
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();

  function fixing(name: string) {
    if (!(name in errors)) return;
    setErrors((cur) => {
      const next = { ...cur };
      delete next[name];
      return next;
    });
    notify.dismiss(FIX_TOAST);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input: Record<string, string> = {
      accountId: String(fd.get("accountId") ?? ""),
      name: String(fd.get("name") ?? ""),
      amount: String(fd.get("amount") ?? ""),
      closeDate: String(fd.get("closeDate") ?? ""),
      productCodes: String(fd.get("productCodes") ?? ""),
      competitorPresent: fd.get("competitorPresent") ? "true" : "false",
      budgetConfirmed: fd.get("budgetConfirmed") ? "true" : "false",
      ...(deal ? {} : { stage: preset }),
    };
    startSaving(async () => {
      const res = deal
        ? await updateOpportunityAction(deal.id, input)
        : await createOpportunityAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(deal ? "Deal saved" : "Deal added");
        onSaved(res.data);
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  const select =
    "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) =>
        fixing(e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "")
      }
      noValidate
      className="flex flex-col gap-1"
    >
      {!deal && (
        <p className="text-mute text-sm">
          Starts in <span className="text-ink font-semibold">{STAGE_LABEL[preset]}</span>.
        </p>
      )}
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.accountId && "text-danger")}>
          Account
        </span>
        <select
          name="accountId"
          defaultValue={deal?.account.id ?? ""}
          className={cn(select, errors.accountId && "border-danger")}
        >
          <option value="">Pick the account</option>
          {deal && !accounts.some((a) => a.id === deal.account.id) && (
            <option value={deal.account.id}>{deal.account.name}</option>
          )}
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {errors.accountId && <span className="text-danger pl-1 text-xs">{errors.accountId}</span>}
      </label>
      <PillField
        name="name"
        label="Deal name"
        defaultValue={deal?.name}
        error={errors.name}
        autoFocus={!deal}
      />
      <PillField
        name="amount"
        inputMode="decimal"
        label="Annual value (K)"
        defaultValue={deal ? kwacha(deal.amount) : ""}
        error={errors.amount}
      />
      <PillField
        name="closeDate"
        type="date"
        label="Expected close"
        defaultValue={deal ? deal.closeDate.toISOString().slice(0, 10) : ""}
        error={errors.closeDate}
      />
      <PillField
        name="productCodes"
        label="Products (optional, comma separated)"
        defaultValue={deal?.productCodes.join(", ") ?? ""}
        error={errors.productCodes}
      />
      <div className="flex flex-col gap-2 pt-3 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="budgetConfirmed"
            defaultChecked={deal?.budgetConfirmed}
            className="accent-ink size-4"
          />
          Budget confirmed
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="competitorPresent"
            defaultChecked={deal?.competitorPresent}
            className="accent-ink size-4"
          />
          A competitor is in the running
        </label>
      </div>
      <div className="mt-4 flex gap-2">
        <AppButton type="submit" loading={saving}>
          Save deal
        </AppButton>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}

const ACTIVITY_LABEL = { NOTE: "Note", CALL: "Call", MEETING: "Meeting" } as const;
const ACTIVITY_TOAST = "activity-form-errors";

/** Log a note, call or meeting (E1-06); it lands here and on the account's timeline. */
function ActivityForm({
  dealId,
  contacts,
  onDone,
}: {
  dealId: string;
  contacts: { id: string; name: string }[];
  onDone: () => void;
}) {
  const [type, setType] = useState<(typeof ACTIVITY_TYPES)[number]>("NOTE");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      type,
      title: String(fd.get("title") ?? ""),
      body: String(fd.get("body") ?? ""),
      contactId: String(fd.get("contactId") ?? ""),
      occurredAt: String(fd.get("occurredAt") ?? ""),
    };
    startSaving(async () => {
      const res = await logActivityAction(dealId, input);
      if (res.ok) {
        notify.dismiss(ACTIVITY_TOAST);
        notify.success(`${ACTIVITY_LABEL[type]} logged`);
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) notify.error("Fix the highlighted fields", { id: ACTIVITY_TOAST });
      else notify.error(res.error.message);
    });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="Log activity"
      className="bg-soft flex flex-col gap-1 rounded-[22px] p-3"
    >
      <div role="radiogroup" aria-label="Type" className="flex gap-1.5">
        {ACTIVITY_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            onClick={() => setType(t)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[13px] transition-colors",
              type === t ? "bg-ink text-shell border-ink" : "bg-card border-line hover:border-ink",
            )}
          >
            {ACTIVITY_LABEL[t]}
          </button>
        ))}
      </div>
      {errors.type && <p className="text-danger text-xs">{errors.type}</p>}
      <PillField name="title" label="What happened" error={errors.title} autoFocus />
      <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
        Notes (optional)
        <textarea
          name="body"
          rows={2}
          maxLength={4000}
          className="bg-card border-line focus:border-ink rounded-[16px] border px-3.5 py-2.5 text-sm font-normal outline-none"
        />
      </label>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.contactId && "text-danger")}>
          With (optional)
        </span>
        <select
          name="contactId"
          defaultValue=""
          className="bg-card focus:border-ink h-[46px] rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none"
        >
          <option value="">No one in particular</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {errors.contactId && <span className="text-danger pl-1 text-xs">{errors.contactId}</span>}
      </label>
      <PillField
        name="occurredAt"
        type="date"
        label="When"
        defaultValue={today}
        max={today}
        error={errors.occurredAt}
      />
      <div className="mt-3 flex gap-2">
        <AppButton type="submit" size="sm" loading={saving}>
          Save activity
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
