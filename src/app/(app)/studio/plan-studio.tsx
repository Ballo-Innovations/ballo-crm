"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { TemplateChannel } from "@prisma/client";
import { CalendarPlus, ChevronDown, ChevronUp, FileText, Save, Trash2, Wand2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import { CHANNEL_ICON } from "@/components/templates/channel-icon";
import { FieldText } from "@/components/templates/field-text";
import { SoftPill } from "@/components/templates/template-bits";
import { useTemplateWords } from "@/components/templates/template-words";
import { cn } from "@/lib/utils";
import {
  createPlanAction,
  deletePlanAction,
  restorePlanAction,
  savePlanItemAsTemplateAction,
  updatePlanAction,
} from "@/modules/studio/actions";
import { addDays, buildPlan, planIcs, snapshotOf } from "@/modules/studio/service";
import {
  PLAN_MAX_DAYS,
  PLAN_MAX_ITEMS,
  type PlanInput,
  type PlanItemRow,
  type PlanRow,
  type StudioViewer,
} from "@/modules/studio/types";
import { textParts, type FieldLabels } from "@/modules/templates/service";
import { CHANNEL_LABEL, TEMPLATE_CHANNELS } from "@/modules/templates/types";

import { dayLabel, fieldClass, labelClass } from "./fields";

/** A message on screen: saved ones have an id (and maybe a template); a new plan's do not. */
type Shown = Omit<PlanItemRow, "id"> & { id: string | null; key: string };
type Current = { savedId: string | null; input: PlanInput; items: Shown[] };
type Errors = Partial<Record<"goal" | "startsOn" | "days" | "count" | "channels", string>>;

const shownOf = (plan: PlanRow): Shown[] => plan.items.map((i) => ({ ...i, key: i.id }));
const inputOf = (plan: PlanRow): PlanInput => ({
  goal: plan.goal,
  startsOn: plan.startsOn,
  days: plan.days,
  count: plan.items.length,
  channels: plan.channels,
});

/** The message with each field as "[First name]": for a calendar entry someone reads. */
function withFieldNames(text: string, labels: FieldLabels): string {
  return textParts(text)
    .map((p) => (p.kind === "text" ? p.text : `[${labels[p.key]}]`))
    .join("");
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileName = (goal: string) =>
  `${
    goal
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "plan"
  }.ics`;

/**
 * The content plan: the moments to send, on which channel, with a first draft of each message.
 * Plans are saved for the whole team; a message can go to the calendar or become a template.
 */
export function PlanStudio({ plans, viewer }: { plans: PlanRow[]; viewer: StudioViewer }) {
  const router = useRouter();
  const fmt = useFormat();
  const words = useTemplateWords();
  const [rows, setRows] = useState(plans);
  const [seen, setSeen] = useState(plans);
  if (seen !== plans) {
    setSeen(plans);
    setRows(plans);
  }
  const [goal, setGoal] = useState("");
  const [days, setDays] = useState(14);
  const [count, setCount] = useState(6);
  const [channels, setChannels] = useState<TemplateChannel[]>([...TEMPLATE_CHANNELS]);
  const [startsOn, setStartsOn] = useState(() =>
    addDays(new Intl.DateTimeFormat("en-CA", { timeZone: fmt.timeZone }).format(new Date()), 1),
  );
  const [current, setCurrent] = useState<Current | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, startSaving] = useTransition();
  const [itemBusy, setItemBusy] = useState<string | null>(null);
  const goalRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const focusResult = useRef(false);

  useEffect(() => {
    if (focusResult.current && current) {
      focusResult.current = false;
      resultRef.current?.focus();
    }
  }, [current]);

  const input = (): PlanInput => ({ goal: goal.trim(), startsOn, days, count, channels });

  function check(): boolean {
    const next: Errors = {};
    if (!goal.trim()) next.goal = "Say what the campaign is for.";
    if (!channels.length) next.channels = "Pick at least one channel.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) next.startsOn = "Pick the first day.";
    setErrors(next);
    if (next.goal) goalRef.current?.focus();
    return !Object.keys(next).length;
  }

  function generate() {
    if (!check()) return;
    const made = input();
    setCurrent({
      // Planning again over a saved plan saves over it; anything else is a new plan.
      savedId: current?.savedId ?? null,
      input: made,
      items: buildPlan(made).map((i) => ({
        ...i,
        id: null,
        key: `new-${i.position}-${i.sendOn}`,
        template: null,
      })),
    });
    setOpen(null);
    focusResult.current = true;
  }

  function toggle(c: TemplateChannel) {
    setChannels((cs) =>
      cs.includes(c)
        ? cs.filter((x) => x !== c)
        : TEMPLATE_CHANNELS.filter((x) => x === c || cs.includes(x)),
    );
    setErrors((e) => ({ ...e, channels: undefined }));
  }

  function openPlan(plan: PlanRow) {
    const i = inputOf(plan);
    setGoal(i.goal);
    setStartsOn(i.startsOn);
    setDays(i.days);
    setCount(i.count);
    setChannels(i.channels);
    setErrors({});
    setCurrent({ savedId: plan.id, input: i, items: shownOf(plan) });
    setOpen(null);
    focusResult.current = true;
  }

  const unsaved = !!current && current.items.some((i) => i.id === null);

  function save(asNew = false) {
    if (!current) return;
    const over = asNew ? null : current.savedId;
    startSaving(async () => {
      const res = over
        ? await updatePlanAction(over, current.input)
        : await createPlanAction(current.input);
      if (!res.ok) {
        setErrors((res.error.fields ?? {}) as Errors);
        notify.error(res.error.message);
        return;
      }
      const plan = res.data;
      setRows((all) => [plan, ...all.filter((p) => p.id !== plan.id)]);
      setCurrent({ savedId: plan.id, input: inputOf(plan), items: shownOf(plan) });
      notify.success(over ? "Plan saved with the new messages" : "Plan saved for the team");
      router.refresh();
    });
  }

  function remove(plan: PlanRow) {
    startSaving(async () => {
      const res = await deletePlanAction(plan.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setRows((all) => all.filter((p) => p.id !== plan.id));
      if (current?.savedId === plan.id) setCurrent(null);
      notify.success(`Deleted the plan for ${plan.goal}`, {
        action: {
          label: "Undo",
          onClick: () => {
            void restorePlanAction(snapshotOf(res.data)).then((back) => {
              if (!back.ok) {
                notify.error(back.error.message);
                return;
              }
              setRows((all) => [back.data, ...all.filter((p) => p.id !== back.data.id)]);
              notify.success("Plan put back");
              router.refresh();
            });
          },
        },
      });
      router.refresh();
    });
  }

  function toCalendar(items: Shown[]) {
    if (!current) return;
    download(
      fileName(current.input.goal),
      planIcs(
        current.input.goal,
        items.map((i) => ({
          id: i.id ?? i.key,
          sendOn: i.sendOn,
          channelLabel: CHANNEL_LABEL[i.channel] === "Email" ? "email" : CHANNEL_LABEL[i.channel],
          moment: i.moment,
          subject: withFieldNames(i.subject, words.labels),
          text: withFieldNames(i.body, words.labels),
        })),
        new Date(),
      ),
    );
    notify.success(
      items.length === 1
        ? `Calendar file for ${dayLabel(items[0]!.sendOn)} downloaded. Open it to add the reminder.`
        : `Calendar file with ${items.length} reminders downloaded. Open it to add them.`,
    );
  }

  async function asTemplate(item: Shown) {
    if (!item.id) return;
    setItemBusy(item.key);
    const res = await savePlanItemAsTemplateAction(item.id);
    setItemBusy(null);
    if (!res.ok) {
      notify.error(res.error.message);
      return;
    }
    const { item: saved, template } = res.data;
    setCurrent(
      (c) =>
        c && {
          ...c,
          items: c.items.map((i) => (i.id === saved.id ? { ...saved, key: saved.id } : i)),
        },
    );
    setRows((all) =>
      all.map((p) =>
        p.id === current?.savedId
          ? { ...p, items: p.items.map((i) => (i.id === saved.id ? saved : i)) }
          : p,
      ),
    );
    notify.success(`Saved as the ${CHANNEL_LABEL[template.channel]} template ${template.name}`, {
      action: { label: "Open it", onClick: () => router.push(`/templates?open=${template.id}`) },
    });
  }

  const savedPlan = current?.savedId ? rows.find((p) => p.id === current.savedId) : undefined;
  const canDelete = (p: PlanRow) => viewer.canDeleteAny || p.createdById === viewer.id;

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <section
        aria-labelledby="plan-form"
        className="bg-card rounded-card flex flex-col gap-3 self-start p-4 md:p-[26px]"
      >
        <h2 id="plan-form" className="text-lg font-semibold">
          Plan a campaign
        </h2>
        <div>
          <label htmlFor="plan-goal" className={labelClass}>
            Goal
          </label>
          <input
            id="plan-goal"
            ref={goalRef}
            value={goal}
            maxLength={120}
            onChange={(e) => {
              setGoal(e.target.value);
              setErrors((x) => ({ ...x, goal: undefined }));
            }}
            placeholder="e.g. Business fibre for market traders"
            className={fieldClass}
            aria-invalid={!!errors.goal}
            aria-describedby={errors.goal ? "plan-goal-error" : undefined}
          />
          {errors.goal && (
            <p id="plan-goal-error" className="text-danger mt-1 text-xs">
              {errors.goal}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="plan-start" className={labelClass}>
              Starts
            </label>
            <input
              id="plan-start"
              type="date"
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
              className={fieldClass}
              aria-invalid={!!errors.startsOn}
            />
            {errors.startsOn && <p className="text-danger mt-1 text-xs">{errors.startsOn}</p>}
          </div>
          <div>
            <label htmlFor="plan-days" className={labelClass}>
              Over (days)
            </label>
            <input
              id="plan-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={PLAN_MAX_DAYS}
              value={days}
              onChange={(e) =>
                setDays(Math.max(1, Math.min(PLAN_MAX_DAYS, Number(e.target.value) || 1)))
              }
              className={fieldClass}
            />
          </div>
        </div>
        <div>
          <label htmlFor="plan-count" className={labelClass}>
            Messages: {count}
          </label>
          <input
            id="plan-count"
            type="range"
            min={1}
            max={PLAN_MAX_ITEMS}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="w-full accent-black"
          />
        </div>
        <fieldset aria-describedby={errors.channels ? "plan-channels-error" : undefined}>
          <legend className={labelClass}>Channels</legend>
          <div className="flex flex-col gap-2">
            {TEMPLATE_CHANNELS.map((c) => (
              <div key={c} className="flex items-center gap-2 text-sm">
                <KitCheckbox
                  id={`plan-ch-${c}`}
                  checked={channels.includes(c)}
                  onChange={() => toggle(c)}
                />
                <label htmlFor={`plan-ch-${c}`}>{CHANNEL_LABEL[c]}</label>
              </div>
            ))}
          </div>
          {errors.channels && (
            <p id="plan-channels-error" className="text-danger mt-1 text-xs">
              {errors.channels}
            </p>
          )}
        </fieldset>
        <AppButton variant="hero" icon={Wand2} onClick={generate}>
          {current ? "Plan again" : "Make the plan"}
        </AppButton>

        <div className="border-line mt-2 flex flex-col gap-2 border-t pt-3">
          <h3 className="text-[13px] font-semibold">Saved plans</h3>
          {rows.length === 0 ? (
            <p className="text-mute text-sm">None yet. A saved plan is kept for the whole team.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {rows.map((p) => (
                <li
                  key={p.id}
                  className={cn(
                    "bg-soft flex items-center gap-2 rounded-[18px] py-1.5 pr-1.5 pl-3",
                    current?.savedId === p.id && "ring-ink ring-[1.5px]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openPlan(p)}
                    aria-current={current?.savedId === p.id ? "true" : undefined}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate text-sm font-semibold">{p.goal}</span>
                    <span className="text-mute block truncate text-xs">
                      {p.items.length} messages from {dayLabel(p.startsOn)}
                      {p.createdBy ? ` · ${p.createdBy}` : ""}
                    </span>
                  </button>
                  {canDelete(p) && (
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Delete the plan for ${p.goal}`}
                      disabled={saving}
                      onClick={() => remove(p)}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section
        aria-labelledby="plan-result"
        className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
      >
        {!current ? (
          <div className="text-mute flex min-h-[300px] flex-col items-center justify-center gap-2 text-center text-sm">
            <Wand2 className="size-6" aria-hidden />
            <h2 id="plan-result" className="text-ink text-base font-semibold">
              No plan open
            </h2>
            <p>Set a goal and press Make the plan, or open a saved plan.</p>
            <p>You get the moments to send, the channel for each, and a first draft to edit.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2
                  id="plan-result"
                  ref={resultRef}
                  tabIndex={-1}
                  className="text-lg font-semibold outline-none"
                >
                  {current.items.length} messages for {current.input.goal}
                </h2>
                <p className="text-mute text-sm">
                  {dayLabel(current.items[0]!.sendOn)} to{" "}
                  {dayLabel(current.items.at(-1)!.sendOn, true)}
                  {savedPlan && !unsaved
                    ? `. Saved ${fmt.date(savedPlan.createdAt, { year: true })}${savedPlan.createdBy ? ` by ${savedPlan.createdBy}` : ""}`
                    : ". Not saved yet"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <AppButton
                  size="sm"
                  variant="tertiary"
                  icon={CalendarPlus}
                  onClick={() => toCalendar(current.items)}
                >
                  Add all to calendar
                </AppButton>
                {unsaved && current.savedId && (
                  <AppButton
                    size="sm"
                    variant="secondary"
                    onClick={() => save(true)}
                    disabled={saving}
                  >
                    Save as a new plan
                  </AppButton>
                )}
                {unsaved && (
                  <AppButton
                    size="sm"
                    variant="primary"
                    icon={Save}
                    onClick={() => save()}
                    disabled={saving}
                  >
                    {saving ? "Saving..." : current.savedId ? "Save over the plan" : "Save plan"}
                  </AppButton>
                )}
              </div>
            </div>
            {unsaved && (
              <p className="bg-soft rounded-[16px] px-4 py-3 text-sm">
                {current.savedId
                  ? "Saving over the plan replaces its messages with these."
                  : viewer.canEditKit
                    ? "Save the plan to keep it for the team and turn its messages into templates."
                    : "Save the plan to keep it for the team."}
              </p>
            )}
            <ol className="flex flex-col gap-2">
              {current.items.map((p) => {
                const expanded = open === p.key;
                const Icon = CHANNEL_ICON[p.channel];
                return (
                  <li key={p.key} className="bg-soft rounded-[20px] p-4">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-mute w-[92px] text-xs tabular-nums">
                        {dayLabel(p.sendOn)}
                      </span>
                      <span className="font-semibold">{p.moment}</span>
                      <SoftPill className="bg-card gap-1">
                        <Icon className="size-3.5" aria-hidden /> {CHANNEL_LABEL[p.channel]}
                      </SoftPill>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`plan-more-${p.key}`}
                        onClick={() => setOpen(expanded ? null : p.key)}
                        className="text-mute hover:text-ink ml-auto inline-flex min-h-8 items-center gap-1 text-xs font-semibold"
                      >
                        {expanded ? "Less" : "More"}
                        {expanded ? (
                          <ChevronUp className="size-3.5" aria-hidden />
                        ) : (
                          <ChevronDown className="size-3.5" aria-hidden />
                        )}
                      </button>
                    </div>
                    {p.subject && (
                      <p className="mt-2 text-sm font-semibold">
                        <FieldText text={p.subject} labels={words.labels} />
                      </p>
                    )}
                    <p className="mt-1 text-sm whitespace-pre-wrap">
                      <FieldText text={p.body} labels={words.labels} />
                    </p>
                    {expanded && (
                      <div id={`plan-more-${p.key}`} className="mt-3 flex flex-col gap-2">
                        <p className="text-mute text-sm">Why then: {p.rationale}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <AppButton
                            size="sm"
                            variant="tertiary"
                            icon={CalendarPlus}
                            onClick={() => toCalendar([p])}
                          >
                            Add to calendar
                          </AppButton>
                          {p.template ? (
                            <AppButton
                              size="sm"
                              variant="tertiary"
                              icon={FileText}
                              onClick={() => router.push(`/templates?open=${p.template!.id}`)}
                            >
                              Open the template
                            </AppButton>
                          ) : viewer.canEditKit && p.id ? (
                            <AppButton
                              size="sm"
                              variant="tertiary"
                              icon={FileText}
                              disabled={itemBusy === p.key}
                              onClick={() => void asTemplate(p)}
                            >
                              {itemBusy === p.key ? "Saving..." : "Save as template"}
                            </AppButton>
                          ) : null}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </section>
    </div>
  );
}
