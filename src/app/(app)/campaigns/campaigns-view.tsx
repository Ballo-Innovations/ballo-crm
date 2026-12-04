"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Megaphone, Plus, Trash2, Trophy } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  approveCampaignAction,
  cancelCampaignAction,
  disqualifySilentAction,
  pickWinnerAction,
  saveSequenceAction,
} from "@/modules/campaigns/actions";
import type { TeamStat, TemplateStat } from "@/modules/campaigns/queries";
import type { SequenceRow } from "@/modules/campaigns/sequences";
import type { CampaignRow } from "@/modules/campaigns/types";

const card = "bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]";
const field =
  "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";

const STATUS_LABEL: Record<CampaignRow["status"], string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Waiting for approval",
  SCHEDULED: "Scheduled",
  SENDING: "Sending",
  SENT: "Sent",
  CANCELLED: "Stopped",
};
const CHANNEL = { sms: "SMS", email: "Email", whatsapp: "WhatsApp" } as const;
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "-");
const when = (d: Date | string | null) =>
  d
    ? new Date(d).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

type Tab = "campaigns" | "sequences" | "team";

export function CampaignsView({
  campaigns,
  team,
  sequences,
  templates,
  manager,
}: {
  campaigns: CampaignRow[];
  team: { people: TeamStat[]; plays: TemplateStat[] };
  sequences: SequenceRow[];
  templates: { id: string; name: string; channel: string }[];
  manager: boolean;
}) {
  const [tab, setTab] = useState<Tab>("campaigns");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Campaigns" className="bg-card flex gap-1 rounded-full p-1">
          {(
            [
              ["campaigns", "Campaigns"],
              ["sequences", "Sequences"],
              ["team", "Team results"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cn(
                "h-9 rounded-full px-4 text-sm font-semibold",
                tab === k ? "bg-ink text-shell" : "text-mute hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Link
          href="/messages?compose=1"
          className="bg-ink text-shell inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold"
        >
          <Megaphone aria-hidden className="size-4" />
          New campaign
        </Link>
      </div>
      {tab === "campaigns" && <CampaignList campaigns={campaigns} />}
      {tab === "sequences" && (
        <Sequences sequences={sequences} templates={templates} manager={manager} />
      )}
      {tab === "team" && <Team team={team} />}
    </>
  );
}

function CampaignList({ campaigns }: { campaigns: CampaignRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [silent, setSilent] = useState<CampaignRow | null>(null);
  const act = (fn: () => Promise<{ ok: boolean; error?: { message: string } }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        notify.error(r.error?.message ?? "That did not work.");
        return;
      }
      notify.success(done);
      router.refresh();
    });

  if (campaigns.length === 0)
    return (
      <section className={card}>
        <EmptyState
          title="No campaigns yet"
          text="Start one from New message: pick a suggested campaign such as upcoming renewals or new leads, and Brutus helps you write it."
          actions={
            <Link href="/messages?compose=1" className="text-sm font-semibold underline">
              Start a campaign
            </Link>
          }
        />
      </section>
    );

  return (
    <>
      <ConfirmDialog
        open={!!silent}
        onOpenChange={(o) => !o && setSilent(null)}
        title={`Disqualify ${silent?.silentLeads ?? 0} silent leads?`}
        description={`They were sent "${silent?.name ?? ""}" over a week ago and never replied. They leave the open lead list, with the campaign as the reason; you can reopen any of them from Leads.`}
        actionLabel="Disqualify"
        busy={pending}
        onConfirm={() => {
          const c = silent;
          if (!c) return;
          start(async () => {
            const r = await disqualifySilentAction(c.id);
            setSilent(null);
            if (!r.ok) {
              notify.error(r.error.message);
              return;
            }
            notify.success(
              `${r.data.disqualified} ${r.data.disqualified === 1 ? "lead" : "leads"} disqualified`,
            );
            router.refresh();
          });
        }}
      />
      <ul aria-label="Campaigns" className="flex flex-col gap-3">
        {campaigns.map((c) => {
          const k = c.counts;
          return (
            <li key={c.id} className={card} data-testid="campaign-row">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">{c.name}</h2>
                  <p className="text-mute text-xs">
                    {CHANNEL[c.channel]} to {k.total} {c.audience ?? "people"} · {c.createdBy} ·{" "}
                    {c.sentAt
                      ? `sent ${when(c.sentAt)}`
                      : c.scheduledAt
                        ? `goes ${when(c.scheduledAt)}`
                        : `created ${when(c.createdAt)}`}
                  </p>
                </div>
                <Pill strong={c.status === "PENDING_APPROVAL"}>{STATUS_LABEL[c.status]}</Pill>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
                {(
                  [
                    ["Sent", k.sent],
                    ["Delivered", k.delivered],
                    ["Replied", k.replied],
                    ["Reply rate", pct(k.replied, k.sent)],
                    ["Failed", k.failed],
                    ["Held back", k.skipped],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label} className="bg-soft rounded-2xl px-2 py-2">
                    <dt className="text-mute text-[11px]">{label}</dt>
                    <dd className="text-sm font-bold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-mute text-xs">
                {c.dealsMoved > 0
                  ? `${c.dealsMoved} deal${c.dealsMoved === 1 ? "" : "s"} on these accounts created or moved within 30 days.`
                  : c.audience === "contacts"
                    ? "No deal on these accounts has moved since."
                    : `${k.queued ? `${k.queued} still queued. ` : ""}Replies show on each lead.`}
              </p>
              {c.variants && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {c.variants.map((v) => (
                    <span
                      key={v.key}
                      className={cn(
                        "rounded-full px-3 py-1",
                        c.winner === v.key ? "bg-ink text-shell" : "bg-soft",
                      )}
                    >
                      Version {v.key}: {v.replied}/{v.sent} replied ({pct(v.replied, v.sent)})
                    </span>
                  ))}
                  {!c.winner &&
                    c.variants.map((v) => (
                      <AppButton
                        key={v.key}
                        size="sm"
                        variant="secondary"
                        icon={Trophy}
                        disabled={pending}
                        onClick={() =>
                          act(
                            () => pickWinnerAction({ campaignId: c.id, winner: v.key }),
                            `Version ${v.key} marked as the winner`,
                          )
                        }
                      >
                        {v.key} won
                      </AppButton>
                    ))}
                </div>
              )}
              {c.silentLeads > 0 && (
                <div className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5 text-sm">
                  <span className="mr-auto">
                    <strong>{c.silentLeads}</strong>{" "}
                    {c.silentLeads === 1 ? "lead has" : "leads have"} not replied in a week.
                  </span>
                  <AppButton
                    size="sm"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => setSilent(c)}
                  >
                    Disqualify them
                  </AppButton>
                </div>
              )}
              {(c.canApprove ||
                ["PENDING_APPROVAL", "SCHEDULED", "SENDING"].includes(c.status)) && (
                <div className="flex flex-wrap justify-end gap-2">
                  {["PENDING_APPROVAL", "SCHEDULED", "SENDING"].includes(c.status) && (
                    <AppButton
                      size="sm"
                      variant="secondary"
                      disabled={pending}
                      onClick={() =>
                        act(() => cancelCampaignAction({ campaignId: c.id }), "Campaign stopped")
                      }
                    >
                      Stop
                    </AppButton>
                  )}
                  {c.canApprove && (
                    <AppButton
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        act(
                          () => approveCampaignAction({ campaignId: c.id }),
                          "Approved and sending",
                        )
                      }
                    >
                      Approve and send
                    </AppButton>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

type StepDraft = {
  waitDays: number;
  action: "SEND_TEMPLATE" | "CREATE_TASK";
  templateId: string;
  taskTitle: string;
};

function Sequences({
  sequences,
  templates,
  manager,
}: {
  sequences: SequenceRow[];
  templates: { id: string; name: string; channel: string }[];
  manager: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [steps, setSteps] = useState<StepDraft[]>([
    { waitDays: 0, action: "SEND_TEMPLATE", templateId: "", taskTitle: "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  const save = () =>
    start(async () => {
      const r = await saveSequenceAction({
        name,
        steps: steps.map((s) => ({
          waitDays: s.waitDays,
          action: s.action,
          templateId: s.action === "SEND_TEMPLATE" ? s.templateId || null : null,
          taskTitle: s.action === "CREATE_TASK" ? s.taskTitle : null,
          taskKind: s.action === "CREATE_TASK" ? "CALL" : null,
        })),
      });
      if (!r.ok) return setError(r.error.message);
      notify.success("Sequence saved");
      setEditing(false);
      setName("");
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-3">
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Follow-up sequences</h2>
            <p className="text-mute text-sm">
              Steps that run by themselves: a message, then another a few working days later, or a
              call task. A person&apos;s sequence stops when they reply. Add people from a record or
              the Messages tab.
            </p>
          </div>
          {manager && !editing && (
            <AppButton icon={Plus} onClick={() => setEditing(true)}>
              New sequence
            </AppButton>
          )}
        </div>
        {editing && (
          <form
            aria-label="New sequence"
            className="border-line flex flex-col gap-3 rounded-2xl border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
            </label>
            <ol className="flex flex-col gap-2">
              {steps.map((s, i) => {
                const set = (patch: Partial<StepDraft>) =>
                  setSteps((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                return (
                  <li
                    key={i}
                    className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl p-2.5"
                  >
                    <span className="text-xs font-semibold">Step {i + 1}</span>
                    <label className="flex items-center gap-1 text-xs">
                      after
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={s.waitDays}
                        onChange={(e) => set({ waitDays: Number(e.target.value) })}
                        className="bg-card w-14 rounded-full px-2 py-1 text-xs"
                        aria-label={`Step ${i + 1} wait in working days`}
                      />
                      working days
                    </label>
                    <select
                      value={s.action}
                      aria-label={`Step ${i + 1} action`}
                      onChange={(e) => set({ action: e.target.value as StepDraft["action"] })}
                      className="bg-card rounded-full px-2 py-1 text-xs"
                    >
                      <option value="SEND_TEMPLATE">Send a template</option>
                      <option value="CREATE_TASK">Create a call task</option>
                    </select>
                    {s.action === "SEND_TEMPLATE" ? (
                      <select
                        value={s.templateId}
                        aria-label={`Step ${i + 1} template`}
                        onChange={(e) => set({ templateId: e.target.value })}
                        className="bg-card min-w-40 flex-1 rounded-full px-2 py-1 text-xs"
                      >
                        <option value="">Pick a template…</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.channel.toLowerCase()})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        value={s.taskTitle}
                        aria-label={`Step ${i + 1} task`}
                        placeholder="Call to follow up"
                        onChange={(e) => set({ taskTitle: e.target.value })}
                        className="bg-card min-w-40 flex-1 rounded-full px-3 py-1 text-xs"
                      />
                    )}
                    {steps.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove step ${i + 1}`}
                        onClick={() => setSteps((all) => all.filter((_, j) => j !== i))}
                        className="text-mute hover:text-ink"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
            {templates.length === 0 && (
              <p className="text-mute text-xs">
                No templates yet: add some in the Templates tab first.
              </p>
            )}
            {error && (
              <p role="alert" className="text-danger text-sm">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <AppButton
                type="button"
                variant="secondary"
                icon={Plus}
                disabled={steps.length >= 10}
                onClick={() =>
                  setSteps((all) => [
                    ...all,
                    { waitDays: 3, action: "SEND_TEMPLATE", templateId: "", taskTitle: "" },
                  ])
                }
              >
                Add a step
              </AppButton>
              <div className="flex gap-2">
                <AppButton type="button" variant="secondary" onClick={() => setEditing(false)}>
                  Cancel
                </AppButton>
                <AppButton type="submit" loading={saving}>
                  Save sequence
                </AppButton>
              </div>
            </div>
          </form>
        )}
      </section>
      {sequences.length === 0 ? (
        !editing && (
          <section className={card}>
            <EmptyState
              title="No sequences yet"
              text={
                manager
                  ? "Build one: for example an SMS intro, an email three days later, then a call task."
                  : "A manager builds sequences; you can then add people to them."
              }
              actions={null}
            />
          </section>
        )
      ) : (
        <ul aria-label="Sequences" className="flex flex-col gap-3">
          {sequences.map((s) => (
            <li key={s.id} className={card}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold">{s.name}</h3>
                <span className="text-mute text-xs">
                  {s.enrolled.active} active · {s.enrolled.replied} replied · {s.enrolled.done}{" "}
                  finished · {s.enrolled.stopped} stopped
                </span>
              </div>
              <ol className="flex flex-col gap-1">
                {s.steps.map((st) => (
                  <li
                    key={st.order}
                    className="bg-soft flex flex-wrap justify-between gap-2 rounded-2xl px-3 py-2 text-sm"
                  >
                    <span>
                      {st.order + 1}.{" "}
                      {st.waitDays ? `After ${st.waitDays} working days: ` : "Straight away: "}
                      {st.action === "SEND_TEMPLATE"
                        ? `send ${st.templateName ?? "a template"}${st.channel ? ` (${st.channel.toLowerCase()})` : ""}`
                        : `task: ${st.taskTitle}`}
                    </span>
                    <span className="text-mute text-xs tabular-nums">
                      {st.action === "SEND_TEMPLATE"
                        ? `${st.sent} sent${st.failed ? `, ${st.failed} failed` : ""}`
                        : `${st.tasks} tasks`}
                    </span>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Team({ team }: { team: { people: TeamStat[]; plays: TemplateStat[] } }) {
  if (team.people.length === 0)
    return (
      <section className={card}>
        <EmptyState
          title="No results yet"
          text="Once campaigns go out, reply rates by person and by campaign show here for the last 90 days."
          actions={null}
        />
      </section>
    );
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className={card} aria-labelledby="people-h">
        <h2 id="people-h" className="text-lg font-semibold">
          By person, last 90 days
        </h2>
        <Table
          head={["Person", "Campaigns", "Sent", "Reply rate"]}
          rows={team.people.map((p) => [p.name, p.campaigns, p.sent, pct(p.replied, p.sent)])}
        />
      </section>
      <section className={card} aria-labelledby="plays-h">
        <h2 id="plays-h" className="text-lg font-semibold">
          By campaign type
        </h2>
        <Table
          head={["Campaign", "Sent", "Replied", "Reply rate"]}
          rows={team.plays.map((p) => [p.name, p.sent, p.replied, pct(p.replied, p.sent)])}
        />
      </section>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-mute text-left text-xs">
            {head.map((h, i) => (
              <th key={h} className={cn("pb-2 font-semibold", i > 0 && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={String(r[0])} className="border-line border-t">
              {r.map((c, i) => (
                <td key={i} className={cn("py-2", i > 0 && "text-right tabular-nums")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
