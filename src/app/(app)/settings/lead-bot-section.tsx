"use client";

// E13-16, E16-04: what answers a new message on each channel before a person does. Per source:
// off, the first reply with three questions, or the AI agent. One switch stops the agent
// everywhere at once.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, OctagonX } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { ErrorState } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { saveBotSettingsAction, setAgentKillSwitchAction } from "@/modules/leadbot/actions";
import {
  BOT_MODES,
  BOT_MODE_LABEL,
  FLOW,
  GREETING_MAX,
  fill,
  type BotMode,
} from "@/modules/leadbot/service";
import type { BotAdminView, BotSourceRow } from "@/modules/leadbot/types";

const fieldCls =
  "border-line bg-card focus-visible:ring-ink w-full rounded-2xl border px-4 py-2.5 text-sm outline-none focus-visible:ring-2";

export function LeadBotSection({ view }: { view: BotAdminView | "error" }) {
  const router = useRouter();
  const fmt = useFormat();
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, start] = useTransition();

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="The automatic replies didn't load" onRetry={() => router.refresh()} />
      </section>
    );
  }

  const agentSources = view.sources.filter((s) => s.mode === "agent").length;

  function setKill(off: boolean) {
    start(async () => {
      const res = await setAgentKillSwitchAction(off).catch(() => null);
      setConfirmStop(false);
      if (res?.ok) {
        notify.success(off ? "The AI agent is stopped everywhere" : "The AI agent is back on");
        router.refresh();
      } else {
        notify.error((res && !res.ok && res.error.message) || "That didn't save. Try again.");
      }
    });
  }

  return (
    <section
      aria-labelledby="lead-bot-heading"
      className="bg-card rounded-card flex min-w-0 flex-col gap-5 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="lead-bot-heading" className="flex items-center gap-2 text-lg font-semibold">
            <Bot aria-hidden className="size-5" />
            Automatic replies
          </h2>
          <p className="text-mute max-w-[660px] text-sm">
            What answers a new message before a person does. It always says it is an automated
            assistant, stops when one of your team replies or the person asks for a human, and never
            writes to anyone on the do-not-contact list.
          </p>
        </div>
        {view.agentOff ? (
          <AppButton variant="secondary" loading={busy} onClick={() => setKill(false)}>
            Turn the AI agent back on
          </AppButton>
        ) : (
          <AppButton
            variant="secondary"
            icon={OctagonX}
            disabled={agentSources === 0}
            title={agentSources === 0 ? "No source uses the AI agent" : undefined}
            onClick={() => setConfirmStop(true)}
          >
            Stop the AI agent
          </AppButton>
        )}
      </div>

      {view.agentOff && (
        <p role="status" className="bg-soft rounded-2xl px-4 py-3 text-sm font-semibold">
          The AI agent is stopped. It sends nothing on any source until you turn it back on. The
          first reply with three questions still runs where it is chosen.
        </p>
      )}

      <ul className="flex flex-col gap-3">
        {view.sources.map((row) => (
          <SourceBot
            key={row.sourceKey}
            row={row}
            organisation={view.organisation}
            defaultGreeting={view.defaultGreeting}
            agentOff={view.agentOff}
          />
        ))}
      </ul>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">
          {`Conversations since ${fmt.date(view.statsSince)}`}
        </h3>
        {view.stats.length === 0 ? (
          <p className="text-mute text-sm">
            Nothing yet. Once a bot or the agent answers someone, the counts show here by source.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-left text-sm">
              <thead className="text-mute text-xs">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-semibold">
                    Source
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-semibold">
                    Handled
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-semibold">
                    Handed over
                  </th>
                  <th scope="col" className="py-2 text-right font-semibold">
                    Booked
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.stats.map((s) => (
                  <tr key={s.sourceKey} className="border-line border-t">
                    <th scope="row" className="py-2.5 pr-3 font-semibold">
                      {s.label}
                    </th>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{s.handled}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{s.handedOver}</td>
                    <td className="py-2.5 text-right tabular-nums">{s.booked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmStop}
        title="Stop the AI agent everywhere?"
        description="It stops at once on every source. Conversations it was in wait for a person. You can turn it back on here."
        actionLabel="Stop the agent"
        busyLabel="Stopping"
        busy={busy}
        onConfirm={() => setKill(true)}
        onOpenChange={setConfirmStop}
      />
    </section>
  );
}

function SourceBot({
  row,
  organisation,
  defaultGreeting,
  agentOff,
}: {
  row: BotSourceRow;
  organisation: string;
  defaultGreeting: string;
  agentOff: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<BotMode>(row.mode);
  const [greeting, setGreeting] = useState(row.greeting);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const dirty = mode !== row.mode || greeting.trim() !== row.greeting;
  const email = row.sourceKey === "email";
  const id = `bot-${row.sourceKey}`;

  function save() {
    start(async () => {
      const res = await saveBotSettingsAction({ sourceKey: row.sourceKey, mode, greeting }).catch(
        () => null,
      );
      if (res?.ok) {
        setError(null);
        notify.success(`${row.label}: ${BOT_MODE_LABEL[res.data.mode].toLowerCase()}`);
        router.refresh();
        return;
      }
      const fields = res && !res.ok ? res.error.fields : undefined;
      setError(fields?.greeting ?? null);
      notify.error((res && !res.ok && res.error.message) || "That didn't save. Try again.");
    });
  }

  return (
    <li className="border-line flex flex-col gap-3 rounded-3xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">{row.label}</h3>
        <Pill strong={row.mode !== "off"}>
          {row.mode === "agent" && agentOff ? "AI agent, stopped" : BOT_MODE_LABEL[row.mode]}
        </Pill>
        {!row.sourceOn && row.mode !== "off" && (
          <span className="text-mute text-xs">
            This source is switched off above, so no messages reach it yet.
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-mode`} className="text-sm font-semibold">
            When a message comes in
          </label>
          <select
            id={`${id}-mode`}
            value={mode}
            onChange={(e) => setMode(e.target.value as BotMode)}
            className={cn(fieldCls, "h-11 rounded-full")}
          >
            {BOT_MODES.map((m) => (
              <option key={m} value={m}>
                {BOT_MODE_LABEL[m]}
              </option>
            ))}
          </select>
          <p className="text-mute text-xs">
            {mode === "off"
              ? "Nothing is sent automatically."
              : email
                ? "Email gets the first reply only: no questions."
                : mode === "agent"
                  ? "Answers product questions from your sheets, asks the three questions, offers the owner's meeting times and hands over."
                  : `Asks, one at a time: ${FLOW.map((f) => f.key).join(", ")}.`}
          </p>
        </div>
        {mode !== "off" && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-greeting`} className="text-sm font-semibold">
              First reply
            </label>
            <textarea
              id={`${id}-greeting`}
              rows={3}
              maxLength={GREETING_MAX}
              value={greeting}
              placeholder={fill(defaultGreeting, { organisation })}
              aria-invalid={!!error || undefined}
              aria-describedby={`${id}-greeting-help`}
              onChange={(e) => setGreeting(e.target.value)}
              className={cn(fieldCls, "resize-y", error && "border-danger")}
            />
            <p
              id={`${id}-greeting-help`}
              className={cn("text-xs", error ? "text-danger" : "text-mute")}
            >
              {error ??
                "Leave it empty to use the wording shown. Write {organisation} where your name goes, and say it is an automated assistant."}
            </p>
          </div>
        )}
      </div>
      {dirty && (
        <div className="flex flex-wrap gap-2">
          <AppButton loading={busy} onClick={save}>
            Save
          </AppButton>
          <AppButton
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setMode(row.mode);
              setGreeting(row.greeting);
              setError(null);
            }}
          >
            Cancel
          </AppButton>
        </div>
      )}
    </li>
  );
}
