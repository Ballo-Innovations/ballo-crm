"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState } from "@/components/shared/page-states";
import { Switch } from "@/components/ui/switch";
import { draftJourneyAction, saveSequenceAction } from "@/modules/campaigns/actions";
import type { SequenceRow } from "@/modules/campaigns/sequences";
import {
  BRANCH_LABEL,
  BRANCH_TESTS,
  JOURNEY_LEAD_STATUSES,
  JOURNEY_TRIGGERS,
  TRIGGER_LABEL,
  describeJourney,
  type BranchTest,
  type JourneyTrigger,
} from "@/modules/journeys/service";

const card = "bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]";
const field =
  "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";
const small = "bg-card rounded-full px-2 py-1 text-xs";

type Action = "SEND_TEMPLATE" | "CREATE_TASK" | "BRANCH";

type StepDraft = {
  waitDays: number;
  action: Action;
  templateId: string;
  taskTitle: string;
  branchOn: BranchTest;
  branchValue: string;
  /** "" ends the journey; otherwise the position (from 0) of the step to jump to. */
  branchTo: string;
};

type Draft = {
  id: string | null;
  name: string;
  trigger: JourneyTrigger;
  triggerValue: string;
  stopOnReply: boolean;
  stopOnStage: boolean;
  steps: StepDraft[];
};

const newStep = (waitDays: number): StepDraft => ({
  waitDays,
  action: "SEND_TEMPLATE",
  templateId: "",
  taskTitle: "",
  branchOn: "REPLIED",
  branchValue: "",
  branchTo: "",
});

const blank = (): Draft => ({
  id: null,
  name: "",
  trigger: "MANUAL",
  triggerValue: "",
  stopOnReply: true,
  stopOnStage: false,
  steps: [newStep(0)],
});

const plain = (key: string) => key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, " ");

/**
 * Follow-up sequences (E14-06) with what makes them journeys (E21-14): people enter by hand or
 * by a trigger, a step can branch on a reply, a lead status or a deal stage, and a person
 * leaves on a reply, a stage change or an opt-out. Brutus can draft one from a sentence; the
 * manager reads it in the builder and saves it.
 */
export function SequencesTab({
  sequences,
  templates,
  stages,
  manager,
  newRequest,
}: {
  sequences: SequenceRow[];
  templates: { id: string; name: string; channel: string }[];
  stages: { key: string; name: string }[];
  manager: boolean;
  /** Bumped by the page's New sequence button: opens a blank sequence (the card's own button goes). */
  newRequest?: number;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const [sentence, setSentence] = useState("");
  const [drafting, startDraft] = useTransition();
  const [draftNote, setDraftNote] = useState<string | null>(null);

  const nameOf = (key: string) => stages.find((s) => s.key === key)?.name ?? plain(key);
  const valuesFor = (kind: "LEAD_STATUS" | "DEAL_STAGE") =>
    kind === "LEAD_STATUS"
      ? JOURNEY_LEAD_STATUSES.map((s) => ({ key: s as string, name: plain(s) }))
      : stages;

  // Only a click while the tab is open: coming back to the tab does not open a blank one.
  const handled = useRef(newRequest);
  useEffect(() => {
    if (!manager || newRequest === handled.current) return;
    handled.current = newRequest;
    setError(null);
    setDraftNote(null);
    setDraft(blank());
  }, [newRequest, manager]);

  const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const setStep = (i: number, p: Partial<StepDraft>) =>
    setDraft((d) =>
      d ? { ...d, steps: d.steps.map((x, j) => (j === i ? { ...x, ...p } : x)) } : d,
    );

  const edit = (s: SequenceRow) => {
    setError(null);
    setDraftNote(null);
    setDraft({
      id: s.id,
      name: s.name,
      trigger: (JOURNEY_TRIGGERS as readonly string[]).includes(s.trigger)
        ? (s.trigger as JourneyTrigger)
        : "MANUAL",
      triggerValue: s.triggerValue ?? "",
      stopOnReply: s.stopOnReply,
      stopOnStage: s.stopOnStage,
      steps: s.steps.map((st) => ({
        waitDays: st.waitDays,
        action: st.action as Action,
        templateId: st.templateId ?? "",
        taskTitle: st.taskTitle ?? "",
        branchOn: (BRANCH_TESTS as readonly string[]).includes(st.branchOn ?? "")
          ? (st.branchOn as BranchTest)
          : "REPLIED",
        branchValue: st.branchValue ?? "",
        branchTo:
          st.branchToOrder === null
            ? ""
            : String(s.steps.findIndex((x) => x.order === st.branchToOrder)),
      })),
    });
  };

  const save = () => {
    if (!draft) return;
    setError(null);
    start(async () => {
      const r = await saveSequenceAction({
        id: draft.id,
        name: draft.name,
        trigger: draft.trigger,
        triggerValue: draft.triggerValue || null,
        stopOnReply: draft.stopOnReply,
        stopOnStage: draft.stopOnStage,
        steps: draft.steps.map((s) => ({
          waitDays: s.waitDays,
          action: s.action,
          templateId: s.action === "SEND_TEMPLATE" ? s.templateId || null : null,
          taskTitle: s.action === "CREATE_TASK" ? s.taskTitle : null,
          taskKind: s.action === "CREATE_TASK" ? "CALL" : null,
          branchOn: s.action === "BRANCH" ? s.branchOn : null,
          branchValue: s.action === "BRANCH" && s.branchOn !== "REPLIED" ? s.branchValue : null,
          branchTo: s.action === "BRANCH" && s.branchTo !== "" ? Number(s.branchTo) : null,
        })),
      });
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      notify.success("Sequence saved");
      setDraft(null);
      setSentence("");
      setDraftNote(null);
      router.refresh();
    });
  };

  const askBrutus = () => {
    setDraftNote(null);
    startDraft(async () => {
      const r = await draftJourneyAction({ sentence }).catch(() => null);
      if (!r || !r.ok) {
        setDraftNote(
          (r && !r.ok && r.error.message) || "Brutus could not draft that. Build it by hand below.",
        );
        return;
      }
      if (r.data.kind === "unavailable") {
        setDraftNote("Brutus could not draft that just now. Build it by hand below.");
        setDraft((d) => d ?? blank());
        return;
      }
      if (r.data.kind === "cannot") {
        setDraftNote(`Brutus: ${r.data.reason}`);
        return;
      }
      const j = r.data.journey;
      setError(null);
      setDraft({
        id: null,
        name: j.name,
        trigger: j.trigger,
        triggerValue: j.triggerValue ?? "",
        stopOnReply: j.stopOnReply,
        stopOnStage: j.stopOnStage,
        steps: j.steps.map((s) => ({
          waitDays: s.waitDays,
          action: s.action,
          templateId: s.templateId ?? "",
          taskTitle: s.taskTitle ?? "",
          branchOn: s.branchOn ?? "REPLIED",
          branchValue: s.branchValue ?? "",
          branchTo: s.branchTo === null ? "" : String(s.branchTo),
        })),
      });
      setDraftNote("Brutus drafted this. Check each step, then save it. Nothing is saved yet.");
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="max-w-[720px]">
            <h2 className="text-lg font-semibold">Follow-up sequences</h2>
            <p className="text-mute text-sm">
              Steps that run by themselves: a message, another a few working days later, a call
              task, or a branch that checks what the person did. People enter when you add them, or
              by themselves when a lead arrives or a deal reaches a stage.
            </p>
          </div>
          {manager && !draft && newRequest === undefined && (
            <AppButton
              icon={Plus}
              onClick={() => {
                setError(null);
                setDraftNote(null);
                setDraft(blank());
              }}
            >
              New sequence
            </AppButton>
          )}
        </div>

        {manager && (
          <form
            aria-label="Draft a sequence with Brutus"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!drafting) askBrutus();
            }}
          >
            <label className="flex min-w-[240px] flex-1 flex-col gap-1.5">
              <span className="text-[13px] font-semibold">
                Or describe it and let Brutus draft it
              </span>
              <input
                value={sentence}
                onChange={(e) => setSentence(e.target.value)}
                placeholder="When a lead arrives, send the welcome SMS, then a call task after 3 days if they have not replied"
                maxLength={400}
                className={field}
              />
            </label>
            <AppButton
              type="submit"
              variant="secondary"
              icon={Sparkles}
              loading={drafting}
              disabled={sentence.trim().length < 10}
            >
              Draft with Brutus
            </AppButton>
          </form>
        )}
        {draftNote && (
          <p role="status" className="bg-soft rounded-2xl px-3.5 py-2.5 text-sm">
            {draftNote}
          </p>
        )}

        {draft && (
          <form
            aria-label={draft.id ? "Edit sequence" : "New sequence"}
            className="border-line flex flex-col gap-4 rounded-2xl border p-3 md:p-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold">Name</span>
              <input
                value={draft.name}
                onChange={(e) => patch({ name: e.target.value })}
                maxLength={80}
                className={field}
              />
            </label>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-[13px] font-semibold">Who enters</legend>
              <div className="flex flex-wrap gap-2">
                <select
                  value={draft.trigger}
                  aria-label="How people enter"
                  onChange={(e) =>
                    patch({ trigger: e.target.value as JourneyTrigger, triggerValue: "" })
                  }
                  className={`${field} max-w-[300px]`}
                >
                  {JOURNEY_TRIGGERS.map((t) => (
                    <option key={t} value={t}>
                      {TRIGGER_LABEL[t]}
                    </option>
                  ))}
                </select>
                {(draft.trigger === "LEAD_STATUS" || draft.trigger === "DEAL_STAGE") && (
                  <select
                    value={draft.triggerValue}
                    aria-label={draft.trigger === "LEAD_STATUS" ? "Lead status" : "Deal stage"}
                    onChange={(e) => patch({ triggerValue: e.target.value })}
                    className={`${field} max-w-[240px]`}
                  >
                    <option value="">Choose…</option>
                    {valuesFor(draft.trigger).map((v) => (
                      <option key={v.key} value={v.key}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {draft.trigger === "DEAL_STAGE" && (
                <p className="text-mute text-xs">
                  The account&apos;s first contact with a phone number or email enters, and the
                  steps run as the deal&apos;s owner.
                </p>
              )}
            </fieldset>

            <fieldset>
              <legend className="mb-1.5 text-[13px] font-semibold">Steps</legend>
              <ol className="flex flex-col gap-2">
                {draft.steps.map((s, i) => (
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
                        onChange={(e) => setStep(i, { waitDays: Number(e.target.value) })}
                        className="bg-card w-14 rounded-full px-2 py-1 text-xs"
                        aria-label={`Step ${i + 1} wait in working days`}
                      />
                      working days
                    </label>
                    <select
                      value={s.action}
                      aria-label={`Step ${i + 1} action`}
                      onChange={(e) => setStep(i, { action: e.target.value as Action })}
                      className={small}
                    >
                      <option value="SEND_TEMPLATE">Send a template</option>
                      <option value="CREATE_TASK">Create a call task</option>
                      <option value="BRANCH">Branch</option>
                    </select>
                    {s.action === "SEND_TEMPLATE" && (
                      <select
                        value={s.templateId}
                        aria-label={`Step ${i + 1} template`}
                        onChange={(e) => setStep(i, { templateId: e.target.value })}
                        className={`${small} min-w-40 flex-1`}
                      >
                        <option value="">Pick a template…</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.channel.toLowerCase()})
                          </option>
                        ))}
                      </select>
                    )}
                    {s.action === "CREATE_TASK" && (
                      <input
                        value={s.taskTitle}
                        aria-label={`Step ${i + 1} task`}
                        placeholder="Call to follow up"
                        maxLength={140}
                        onChange={(e) => setStep(i, { taskTitle: e.target.value })}
                        className="bg-card min-w-40 flex-1 rounded-full px-3 py-1 text-xs"
                      />
                    )}
                    {s.action === "BRANCH" && (
                      <>
                        <span className="text-xs">if</span>
                        <select
                          value={s.branchOn}
                          aria-label={`Step ${i + 1} test`}
                          onChange={(e) =>
                            setStep(i, { branchOn: e.target.value as BranchTest, branchValue: "" })
                          }
                          className={small}
                        >
                          {BRANCH_TESTS.map((t) => (
                            <option key={t} value={t}>
                              {BRANCH_LABEL[t]}
                            </option>
                          ))}
                        </select>
                        {s.branchOn !== "REPLIED" && (
                          <select
                            value={s.branchValue}
                            aria-label={`Step ${i + 1} ${s.branchOn === "LEAD_STATUS" ? "status" : "stage"}`}
                            onChange={(e) => setStep(i, { branchValue: e.target.value })}
                            className={small}
                          >
                            <option value="">Choose…</option>
                            {valuesFor(s.branchOn).map((v) => (
                              <option key={v.key} value={v.key}>
                                {v.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <span className="text-xs">then</span>
                        <select
                          value={s.branchTo}
                          aria-label={`Step ${i + 1} goes to`}
                          onChange={(e) => setStep(i, { branchTo: e.target.value })}
                          className={small}
                        >
                          <option value="">end the sequence</option>
                          {draft.steps.map((_, j) =>
                            j > i ? (
                              <option key={j} value={String(j)}>
                                go to step {j + 1}
                              </option>
                            ) : null,
                          )}
                        </select>
                        <span className="text-mute text-xs">otherwise carry on</span>
                      </>
                    )}
                    {draft.steps.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove step ${i + 1}`}
                        onClick={() =>
                          patch({
                            steps: draft.steps
                              .filter((_, j) => j !== i)
                              // A branch that pointed past the removed step ends instead.
                              .map((x) => ({ ...x, branchTo: "" })),
                          })
                        }
                        className="text-mute hover:text-ink ml-auto grid size-8 place-items-center rounded-full"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ol>
              {templates.length === 0 && (
                <p className="text-mute mt-2 text-xs">
                  No templates yet: add some in the Templates tab first.
                </p>
              )}
            </fieldset>

            <fieldset className="flex flex-col gap-2.5">
              <legend className="mb-1.5 text-[13px] font-semibold">When a person leaves</legend>
              <label className="flex items-center gap-2.5 text-sm">
                <Switch
                  checked={draft.stopOnReply}
                  onCheckedChange={(v) => patch({ stopOnReply: v })}
                />
                When they reply
              </label>
              <label className="flex items-center gap-2.5 text-sm">
                <Switch
                  checked={draft.stopOnStage}
                  onCheckedChange={(v) => patch({ stopOnStage: v })}
                />
                When their lead status or deal stage changes
              </label>
              <p className="text-mute text-xs">
                Someone on the do-not-contact list always leaves, and is never messaged.
                {!draft.stopOnReply ? " A reply is kept, so a branch can check for it." : ""}
              </p>
            </fieldset>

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
                disabled={draft.steps.length >= 10}
                onClick={() => patch({ steps: [...draft.steps, newStep(3)] })}
              >
                Add a step
              </AppButton>
              <div className="flex gap-2">
                <AppButton type="button" variant="secondary" onClick={() => setDraft(null)}>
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
        !draft && (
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
          {sequences.map((s) => {
            const lines = describeJourney(
              {
                trigger: s.trigger,
                triggerValue: s.triggerValue,
                stopOnReply: s.stopOnReply,
                stopOnStage: s.stopOnStage,
                steps: s.steps.map((st) => ({
                  waitDays: st.waitDays,
                  action: st.action,
                  templateName: st.templateName
                    ? `${st.templateName}${st.channel ? ` (${st.channel.toLowerCase()})` : ""}`
                    : null,
                  taskTitle: st.taskTitle,
                  branchOn: st.branchOn,
                  branchValue: st.branchValue,
                  branchTo:
                    st.branchToOrder === null
                      ? null
                      : s.steps.findIndex((x) => x.order === st.branchToOrder),
                })),
              },
              nameOf,
            );
            return (
              <li key={s.id} className={card} data-sequence={s.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{s.name}</h3>
                  <span className="flex items-center gap-3">
                    <span className="text-mute text-xs">
                      {s.enrolled.active} active · {s.enrolled.replied} replied · {s.enrolled.done}{" "}
                      finished · {s.enrolled.stopped} stopped
                    </span>
                    {manager && (
                      <AppButton
                        variant="secondary"
                        size="sm"
                        icon={Pencil}
                        onClick={() => edit(s)}
                      >
                        Edit
                      </AppButton>
                    )}
                  </span>
                </div>
                <p className="text-mute text-sm">{lines[0]}</p>
                <ol className="flex flex-col gap-1">
                  {s.steps.map((st, i) => (
                    <li
                      key={st.order}
                      className="bg-soft flex flex-wrap justify-between gap-2 rounded-2xl px-3 py-2 text-sm"
                    >
                      <span>{lines[i + 1]}</span>
                      <span className="text-mute text-xs tabular-nums">
                        {st.action === "SEND_TEMPLATE"
                          ? `${st.sent} sent${st.failed ? `, ${st.failed} failed` : ""}`
                          : st.action === "BRANCH"
                            ? `${st.branchedYes} yes, ${st.branchedNo} no`
                            : `${st.tasks} tasks`}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="text-mute text-xs">{lines.at(-1)}.</p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
