"use client";

import { useState } from "react";
import {
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Save,
  Trash2,
  Wand2,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { cn } from "@/lib/utils";
import { buildPlan, type Channel, type PlanItem } from "@/modules/studio/service";

import type { MessageTemplate } from "./message-studio";
import { fieldClass, labelClass, uid, useStored, when } from "./store";

type SavedPlan = {
  id: string;
  goal: string;
  items: (PlanItem & { scheduled?: boolean })[];
  savedAt: string;
};

const CHANNEL_LABEL: Record<Channel, string> = { sms: "SMS", whatsapp: "WhatsApp", email: "Email" };
const CHANNEL_CLASS: Record<Channel, string> = {
  sms: "bg-[#e6eefc] text-[#1d3f8a]",
  whatsapp: "bg-[#e3f2d0] text-[#2f5a0c]",
  email: "bg-[#f1e6fb] text-[#5b2287]",
};

/** A content plan: the moments to post, on which channel, with a first draft of each message. */
export function PlanStudio() {
  const [goal, setGoal] = useState("");
  const [days, setDays] = useState(14);
  const [count, setCount] = useState(6);
  const [channels, setChannels] = useState<Channel[]>(["sms", "whatsapp", "email"]);
  const [start, setStart] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
  );
  const [plan, setPlan] = useState<(PlanItem & { scheduled?: boolean })[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useStored<SavedPlan[]>("plans", []);
  const [, setMessages] = useStored<MessageTemplate[]>("messages", []);

  function generate() {
    setTried(true);
    if (!goal.trim() || channels.length === 0) return;
    setPlan(buildPlan({ goal, start: new Date(`${start}T00:00:00Z`), days, count, channels }));
    setOpen(null);
  }
  function toggle(c: Channel) {
    setChannels((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));
  }
  function asTemplate(p: PlanItem) {
    if (p.channel === "email") {
      void navigator.clipboard
        .writeText(p.sample)
        .then(() => notify.success("Copied. Paste it into an email template."));
      return;
    }
    setMessages((all) => [
      {
        id: uid("m"),
        name: `${p.moment}: ${goal.trim()}`.slice(0, 80),
        channel: p.channel === "whatsapp" ? "whatsapp" : "sms",
        purpose: "Advert",
        body: p.sample,
        updatedAt: new Date().toISOString(),
      },
      ...all,
    ]);
    notify.success("Saved to SMS and WhatsApp templates");
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <section className="bg-card rounded-card flex flex-col gap-3 self-start p-4 md:p-[26px]">
        <h2 className="text-lg font-semibold">Plan a campaign</h2>
        <label>
          <span className={labelClass}>Goal</span>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. Business fibre for market traders"
            className={fieldClass}
            aria-invalid={tried && !goal.trim()}
          />
          {tried && !goal.trim() && (
            <span className="text-danger mt-1 block text-xs">Say what the campaign is for.</span>
          )}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelClass}>Starts</span>
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={fieldClass}
            />
          </label>
          <label>
            <span className={labelClass}>Over (days)</span>
            <input
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
              className={fieldClass}
            />
          </label>
        </div>
        <label>
          <span className={labelClass}>Messages: {count}</span>
          <input
            type="range"
            min={1}
            max={20}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="w-full accent-black"
          />
        </label>
        <fieldset>
          <legend className={labelClass}>Channels</legend>
          <div className="flex flex-col gap-2">
            {(Object.keys(CHANNEL_LABEL) as Channel[]).map((c) => (
              <div key={c} className="flex items-center gap-2 text-sm">
                <KitCheckbox
                  id={`ch-${c}`}
                  checked={channels.includes(c)}
                  onChange={() => toggle(c)}
                />
                <label htmlFor={`ch-${c}`}>{CHANNEL_LABEL[c]}</label>
              </div>
            ))}
          </div>
          {tried && channels.length === 0 && (
            <span className="text-danger mt-1 block text-xs">Pick at least one channel.</span>
          )}
        </fieldset>
        <AppButton variant="hero" icon={Wand2} onClick={generate}>
          {plan ? "Plan again" : "Make the plan"}
        </AppButton>

        {saved.length > 0 && (
          <div className="border-line mt-2 flex flex-col gap-2 border-t pt-3">
            <p className="text-[13px] font-semibold">Saved plans</p>
            {saved.map((s) => (
              <div
                key={s.id}
                className="bg-soft flex items-center gap-2 rounded-full py-1 pr-1 pl-3"
              >
                <button
                  type="button"
                  onClick={() => {
                    setGoal(s.goal);
                    setPlan(s.items);
                  }}
                  className="min-w-0 flex-1 truncate text-left text-sm"
                >
                  {s.goal}{" "}
                  <span className="text-mute">
                    · {s.items.filter((i) => i.scheduled).length}/{s.items.length} on calendar
                  </span>
                </button>
                <AppButton
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  aria-label={`Delete plan ${s.goal}`}
                  onClick={() => {
                    const before = saved;
                    setSaved((all) => all.filter((x) => x.id !== s.id));
                    notify.undoable("Plan deleted", () => setSaved(before));
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]">
        {!plan ? (
          <div className="text-mute flex min-h-[300px] flex-col items-center justify-center gap-2 text-center text-sm">
            <Wand2 className="size-6" />
            <p>Set a goal and press Make the plan.</p>
            <p>You get the moments to post, the channel for each, and a first draft to edit.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                {plan.length} messages for &quot;{goal}&quot;
              </h2>
              <AppButton
                size="sm"
                variant="secondary"
                icon={Save}
                onClick={() => {
                  setSaved((all) => [
                    {
                      id: uid("p"),
                      goal: goal.trim(),
                      items: plan,
                      savedAt: new Date().toISOString(),
                    },
                    ...all.filter((x) => x.goal !== goal.trim()),
                  ]);
                  notify.success("Plan saved");
                }}
              >
                Save plan
              </AppButton>
            </div>
            <ol className="flex flex-col gap-2">
              {plan.map((p, i) => {
                const expanded = open === p.id;
                return (
                  <li key={p.id} className="bg-soft rounded-[20px] p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-mute w-24 text-xs tabular-nums">
                        {when(`${p.date}T09:00:00Z`).split(",")[0]}
                      </span>
                      <span className="font-semibold">{p.moment}</span>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                          CHANNEL_CLASS[p.channel],
                        )}
                      >
                        {CHANNEL_LABEL[p.channel]}
                      </span>
                      {p.scheduled && (
                        <span className="text-mute inline-flex items-center gap-1 text-xs">
                          <Check className="size-3.5" /> On calendar
                        </span>
                      )}
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setOpen(expanded ? null : p.id)}
                        className="text-mute hover:text-ink ml-auto inline-flex items-center gap-1 text-xs font-semibold"
                      >
                        {expanded ? "Less" : "More"}{" "}
                        {expanded ? (
                          <ChevronUp className="size-3.5" />
                        ) : (
                          <ChevronDown className="size-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="mt-2 text-sm whitespace-pre-wrap">{p.sample}</p>
                    {expanded && (
                      <div className="mt-3 flex flex-col gap-2">
                        <p className="text-mute text-sm">Why: {p.rationale}</p>
                        <div className="flex flex-wrap gap-2">
                          <AppButton
                            size="sm"
                            variant="tertiary"
                            icon={CalendarPlus}
                            disabled={p.scheduled}
                            onClick={() => {
                              setPlan(
                                (all) =>
                                  all &&
                                  all.map((x, j) => (j === i ? { ...x, scheduled: true } : x)),
                              );
                              notify.success(`Added to the calendar for ${p.date}`);
                            }}
                          >
                            {p.scheduled ? "On calendar" : "Add to calendar"}
                          </AppButton>
                          <AppButton
                            size="sm"
                            variant="tertiary"
                            icon={Copy}
                            onClick={() => asTemplate(p)}
                          >
                            {p.channel === "email" ? "Copy text" : "Save as template"}
                          </AppButton>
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
