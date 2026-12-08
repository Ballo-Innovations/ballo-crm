"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, Plus, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { decideBotReply, localClock, type BotConfig } from "@/modules/whatsapp/bot";
import { saveWhatsAppBotAction } from "@/modules/whatsapp/actions";
import type { BotSettingsView } from "@/modules/whatsapp/bot-store";

type RuleDraft = { keywords: string; reply: string };

const REASON: Record<string, string> = {
  HANDOVER: "Handover to a person",
  RULE: "Keyword rule",
  AWAY: "Away message",
  WELCOME: "Welcome",
  FALLBACK: "Fallback",
};

const inputCls =
  "border-line bg-card focus-visible:ring-ink w-full rounded-2xl border px-4 py-2.5 text-sm outline-none focus-visible:ring-2";

function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string;
  children: (id: string, describedBy: string | undefined) => React.ReactNode;
}) {
  const id = useMemo(() => `bot-${label.replace(/\W+/g, "-").toLowerCase()}`, [label]);
  const describedBy = error ? `${id}-err` : help ? `${id}-help` : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children(id, describedBy)}
      {error ? (
        <p id={`${id}-err`} className="text-danger text-xs">
          {error}
        </p>
      ) : help ? (
        <p id={`${id}-help`} className="text-mute text-xs">
          {help}
        </p>
      ) : null}
    </div>
  );
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "focus-visible:ring-ink relative h-7 w-12 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
        checked ? "bg-ink" : "bg-line",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "bg-card absolute top-1 left-1 size-5 rounded-full shadow transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

/** Settings > Messaging > WhatsApp: the auto-reply bot on the organisation's own number. */
export function WhatsAppBotSection({ view }: { view: BotSettingsView }) {
  const router = useRouter();
  const [saving, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const c = view.config;
  const [enabled, setEnabled] = useState(c.enabled);
  const [welcome, setWelcome] = useState(c.welcome);
  const [rules, setRules] = useState<RuleDraft[]>(
    c.rules.map((r) => ({ keywords: r.keywords.join(", "), reply: r.reply })),
  );
  const [awayOn, setAwayOn] = useState(c.away.enabled);
  const [openHour, setOpenHour] = useState(String(c.away.openHour));
  const [closeHour, setCloseHour] = useState(String(c.away.closeHour));
  const [weekends, setWeekends] = useState(c.away.weekends);
  const [awayMsg, setAwayMsg] = useState(c.away.message);
  const [fallback, setFallback] = useState(c.fallback);
  const [handoverKeyword, setHandoverKeyword] = useState(c.handoverKeyword);
  const [handoverReply, setHandoverReply] = useState(c.handoverReply);
  const [trial, setTrial] = useState("");
  const [trialFirst, setTrialFirst] = useState(true);

  function draft(): BotConfig {
    return {
      enabled,
      welcome: welcome.trim(),
      rules: rules
        .map((r) => ({
          keywords: r.keywords
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean),
          reply: r.reply.trim(),
        }))
        .filter((r) => r.keywords.length || r.reply),
      away: {
        enabled: awayOn,
        openHour: Number(openHour),
        closeHour: Number(closeHour),
        weekends,
        message: awayMsg.trim(),
      },
      fallback: fallback.trim(),
      handoverKeyword: handoverKeyword.trim(),
      handoverReply: handoverReply.trim(),
    };
  }

  const clock = localClock(new Date(), view.timeZone);
  const preview = trial.trim()
    ? decideBotReply(
        { ...draft(), enabled: true },
        {
          message: trial,
          firstToday: trialFirst,
          handedOver: false,
          localHour: clock.hour,
          localDay: clock.day,
        },
      )
    : undefined;

  function save() {
    start(async () => {
      const res = await saveWhatsAppBotAction(draft());
      if (res.ok) {
        setErrors({});
        notify.success(res.data.enabled ? "Bot saved and on" : "Bot saved");
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      notify.error(res.error.fields ? "Check the highlighted fields." : res.error.message);
    });
  }

  const hours = Array.from({ length: 24 }, (_, h) => ({
    value: String(h),
    label: `${String(h).padStart(2, "0")}:00`,
  }));

  return (
    <section
      aria-labelledby="wa-bot-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-5 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="bg-soft grid size-11 shrink-0 place-items-center rounded-full"
          >
            <Bot className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 id="wa-bot-h" className="text-[17px] font-bold">
              Auto-reply bot
            </h2>
            <p className="text-mute text-sm">
              Answers WhatsApp messages to your number by itself. Every reply shows in Messages.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Pill strong={enabled}>{enabled ? "On" : "Off"}</Pill>
          <Switch checked={enabled} onChange={setEnabled} label="Bot on" />
        </div>
      </div>

      {!view.hasOwnNumber && (
        <p role="status" className="border-line rounded-2xl border px-4 py-3 text-sm">
          The bot answers on your own number only. Connect it above first; you can set the bot up
          now and it starts once the number is connected.
        </p>
      )}

      <Field
        label="Welcome message"
        help="Sent once a day, the first time someone writes. Leave empty for none."
        error={errors.welcome}
      >
        {(id, d) => (
          <textarea
            id={id}
            aria-describedby={d}
            rows={2}
            value={welcome}
            onChange={(e) => setWelcome(e.target.value)}
            className={inputCls}
          />
        )}
      </Field>

      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-sm font-semibold">Keyword replies</h3>
          <p className="text-mute text-xs">
            A message with any of the words gets the reply. The first matching rule wins.
          </p>
        </div>
        {rules.length === 0 && (
          <p className="text-mute bg-soft rounded-2xl px-4 py-3 text-sm">
            No keyword replies yet. Add one for the questions you get most, such as prices or
            opening hours.
          </p>
        )}
        <ol className="flex flex-col gap-3">
          {rules.map((r, i) => (
            <li key={i} className="border-line flex flex-col gap-3 rounded-2xl border p-3 md:p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-mute text-xs font-semibold">Rule {i + 1}</span>
                <AppButton
                  variant="tertiary"
                  size="sm"
                  icon={Trash2}
                  aria-label={`Remove rule ${i + 1}`}
                  onClick={() => setRules(rules.filter((_, j) => j !== i))}
                >
                  Remove
                </AppButton>
              </div>
              <Field
                label={`Rule ${i + 1} keywords`}
                help="Separate with commas, e.g. price, cost, quote."
                error={errors[`rules.${i}.keywords`]}
              >
                {(id, d) => (
                  <input
                    id={id}
                    aria-describedby={d}
                    value={r.keywords}
                    onChange={(e) =>
                      setRules(
                        rules.map((x, j) => (j === i ? { ...x, keywords: e.target.value } : x)),
                      )
                    }
                    className={inputCls}
                  />
                )}
              </Field>
              <Field label={`Rule ${i + 1} reply`} error={errors[`rules.${i}.reply`]}>
                {(id, d) => (
                  <textarea
                    id={id}
                    aria-describedby={d}
                    rows={2}
                    value={r.reply}
                    onChange={(e) =>
                      setRules(rules.map((x, j) => (j === i ? { ...x, reply: e.target.value } : x)))
                    }
                    className={inputCls}
                  />
                )}
              </Field>
            </li>
          ))}
        </ol>
        {rules.length < 20 && (
          <div>
            <AppButton
              variant="tertiary"
              size="sm"
              icon={Plus}
              onClick={() => setRules([...rules, { keywords: "", reply: "" }])}
            >
              Add keyword reply
            </AppButton>
          </div>
        )}
      </div>

      <div className="border-line flex flex-col gap-3 rounded-2xl border p-3 md:p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Away message</h3>
            <p className="text-mute text-xs">
              Outside office hours ({view.timeZone}), once a day. Keyword replies still answer.
            </p>
          </div>
          <Switch checked={awayOn} onChange={setAwayOn} label="Away message on" />
        </div>
        {awayOn && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Opens at">
                {(id) => (
                  <select
                    id={id}
                    value={openHour}
                    onChange={(e) => setOpenHour(e.target.value)}
                    className={inputCls}
                  >
                    {hours.map((h) => (
                      <option key={h.value} value={h.value}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Closes at" error={errors["away.closeHour"]}>
                {(id, d) => (
                  <select
                    id={id}
                    aria-describedby={d}
                    value={closeHour}
                    onChange={(e) => setCloseHour(e.target.value)}
                    className={inputCls}
                  >
                    {hours.map((h) => (
                      <option key={h.value} value={h.value}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <label className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={weekends}
                onChange={(e) => setWeekends(e.target.checked)}
                className="accent-ink size-4"
              />
              Open at weekends too
            </label>
            <Field label="Away message text" error={errors["away.message"]}>
              {(id, d) => (
                <textarea
                  id={id}
                  aria-describedby={d}
                  rows={2}
                  value={awayMsg}
                  onChange={(e) => setAwayMsg(e.target.value)}
                  className={inputCls}
                />
              )}
            </Field>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field
          label="Talk-to-a-person word"
          help="Someone who writes it gets the reply below, and the bot leaves the chat to your team for 24 hours."
          error={errors.handoverKeyword}
        >
          {(id, d) => (
            <input
              id={id}
              aria-describedby={d}
              value={handoverKeyword}
              onChange={(e) => setHandoverKeyword(e.target.value)}
              className={inputCls}
            />
          )}
        </Field>
        <Field label="Handover reply" error={errors.handoverReply}>
          {(id, d) => (
            <textarea
              id={id}
              aria-describedby={d}
              rows={2}
              value={handoverReply}
              onChange={(e) => setHandoverReply(e.target.value)}
              className={inputCls}
            />
          )}
        </Field>
      </div>

      <Field
        label="Fallback reply"
        help="When nothing else fits. Leave empty and the bot stays quiet so your team answers."
        error={errors.fallback}
      >
        {(id, d) => (
          <textarea
            id={id}
            aria-describedby={d}
            rows={2}
            value={fallback}
            onChange={(e) => setFallback(e.target.value)}
            className={inputCls}
          />
        )}
      </Field>

      <div className="bg-soft flex flex-col gap-3 rounded-2xl p-3 md:p-4">
        <h3 className="text-sm font-semibold">Try it</h3>
        <Field
          label="A customer writes"
          help="Uses the settings above, saved or not. Nothing is sent."
        >
          {(id, d) => (
            <input
              id={id}
              aria-describedby={d}
              placeholder="e.g. How much is the fibre plan?"
              value={trial}
              onChange={(e) => setTrial(e.target.value)}
              className={inputCls}
            />
          )}
        </Field>
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={trialFirst}
            onChange={(e) => setTrialFirst(e.target.checked)}
            className="accent-ink size-4"
          />
          Their first message today
        </label>
        {preview !== undefined && (
          <div aria-live="polite" className="flex flex-col gap-1">
            {preview ? (
              <>
                <span className="text-mute text-xs">
                  The bot answers ({REASON[preview.reason]}):
                </span>
                <p className="bg-card rounded-2xl rounded-tl-sm px-4 py-3 text-sm whitespace-pre-wrap">
                  {preview.reply}
                </p>
              </>
            ) : (
              <p className="text-mute text-sm">
                The bot stays quiet; your team answers this one in Messages.
              </p>
            )}
          </div>
        )}
      </div>

      <div>
        <AppButton loading={saving} onClick={save}>
          Save bot
        </AppButton>
      </div>
    </section>
  );
}
