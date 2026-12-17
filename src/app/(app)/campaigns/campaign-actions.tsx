"use client";

import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CampaignStatus } from "@prisma/client";
import { CircleAlert, ListChecks, Phone, Repeat, Send, Sparkles, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  approveCampaignAction,
  cancelCampaignAction,
  disqualifySilentAction,
  draftMessageAction,
  followUpCampaignAction,
  followUpSequenceAction,
  followUpTasksAction,
  pickWinnerAction,
  resumeCampaignAction,
  sendTestAction,
} from "@/modules/campaigns/actions";
import type { SequenceRow } from "@/modules/campaigns/sequences";
import {
  capEndsAt,
  UNDO_STOP_MINUTES,
  whenIn,
  whenText,
  type CampaignChannel,
} from "@/modules/campaigns/service";
import type { CampaignRow } from "@/modules/campaigns/types";
import { listComposerTemplatesAction } from "@/modules/templates/actions";
import type { TemplateRow } from "@/modules/templates/types";

import {
  CHANNEL_LABEL,
  firstName,
  int,
  plural,
  useCampaignWords,
  useCampaigns,
} from "./campaign-bits";

export type FollowUpKind = "message" | "sequence" | "calls";

type Actions = {
  busy: boolean;
  approve: (c: CampaignRow) => void;
  askStop: (c: CampaignRow) => void;
  resume: (c: CampaignRow) => void;
  test: (c: CampaignRow) => void;
  followUp: (c: CampaignRow, kind?: FollowUpKind) => void;
  askDisqualify: (c: CampaignRow) => void;
  pickWinner: (c: CampaignRow, key: string) => void;
};

const ActionsCtx = createContext<Actions | null>(null);

export function useCampaignActions(): Actions {
  const a = useContext(ActionsCtx);
  if (!a) throw new Error("useCampaignActions outside CampaignActions");
  return a;
}

const TEMPLATE_CHANNEL: Record<CampaignChannel, string> = {
  sms: "SMS",
  email: "EMAIL",
  whatsapp: "WHATSAPP",
};
const PHONE_KEY = "ballo.campaigns.testPhone";
export const field =
  "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";

/**
 * Everything a campaign's buttons do, for the list, the calendar and the detail alike: approve,
 * Stop (asked first, with Undo after), Send me a test, the follow-ups for the people who did not
 * reply, Disqualify (asked first) and picking an A/B winner. The dialogs live here once.
 */
export function CampaignActions({
  sequences,
  children,
}: {
  sequences: SequenceRow[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { now, rules } = useCampaigns();
  const words = useCampaignWords();
  const [busy, start] = useTransition();
  const [stopFor, setStopFor] = useState<CampaignRow | null>(null);
  const [dqFor, setDqFor] = useState<CampaignRow | null>(null);
  const [testFor, setTestFor] = useState<CampaignRow | null>(null);
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [follow, setFollow] = useState<{ c: CampaignRow; kind: FollowUpKind | null } | null>(null);

  const done = (message: string) => {
    notify.success(message);
    router.refresh();
  };

  function resume(c: CampaignRow) {
    start(async () => {
      const r = await resumeCampaignAction({ campaignId: c.id });
      if (!r.ok) {
        notify.error(r.error.message);
        return;
      }
      done(
        r.data.status === CampaignStatus.PENDING_APPROVAL
          ? "Back to waiting for approval"
          : r.data.status === CampaignStatus.SENDING
            ? "Sending again"
            : "Back on, as it was booked",
      );
    });
  }

  function sendTest(c: CampaignRow, to: string) {
    start(async () => {
      const r = await sendTestAction({ campaignId: c.id, to });
      if (!r.ok) {
        if (r.error.fields?.to) {
          setPhoneError(r.error.fields.to);
          return;
        }
        setTestFor(null);
        notify.error(r.error.message);
        return;
      }
      if (c.channel !== "email") {
        try {
          localStorage.setItem(PHONE_KEY, to);
        } catch {
          // private mode: nothing to remember
        }
      }
      setTestFor(null);
      done(`Test sent to ${r.data.to}`);
    });
  }

  const actions: Actions = {
    busy,
    approve(c) {
      start(async () => {
        const r = await approveCampaignAction({ campaignId: c.id });
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        done(
          r.data.status === CampaignStatus.SCHEDULED
            ? `Approved. It goes ${whenIn(c.at, new Date(), rules.timeZone)}.`
            : "Approved. It is going out now.",
        );
      });
    },
    askStop: setStopFor,
    resume,
    test(c) {
      if (c.channel === "email") {
        sendTest(c, "");
        return;
      }
      let saved = "";
      try {
        saved = localStorage.getItem(PHONE_KEY) ?? "";
      } catch {
        saved = "";
      }
      setPhone(saved);
      setPhoneError(null);
      setTestFor(c);
    },
    followUp(c, kind) {
      setFollow({ c, kind: kind ?? null });
    },
    askDisqualify: setDqFor,
    pickWinner(c, key) {
      start(async () => {
        const r = await pickWinnerAction({ campaignId: c.id, winner: key });
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        done(`Version ${key} marked as the winner`);
      });
    },
  };

  const stopping = stopFor?.status === CampaignStatus.SENDING;
  const k = stopFor?.counts;
  const gone = k ? k.reached + k.failed : 0;

  return (
    <ActionsCtx.Provider value={actions}>
      {children}

      <ConfirmDialog
        open={!!stopFor}
        onOpenChange={(o) => !o && setStopFor(null)}
        title={stopping ? "Stop sending?" : "Stop this campaign?"}
        description={
          !stopFor || !k
            ? ""
            : stopping
              ? `The ${int(k.queued)} ${plural(k.queued, "message", "messages")} still queued will not go. The ${int(gone)} already sent stay sent, and replies still come in. You can undo this for ${UNDO_STOP_MINUTES} minutes.`
              : `Nobody gets it: ${
                  stopFor.status === CampaignStatus.PENDING_APPROVAL
                    ? `it will not go to the ${int(k.queued)} ${words.aud(stopFor.audience, k.queued)} once approved`
                    : +stopFor.at > +now
                      ? `it will not go ${whenIn(stopFor.at, now, rules.timeZone)}`
                      : "it will not go"
                }. It moves to Stopped, where you can still see who it was for. You can undo this for ${UNDO_STOP_MINUTES} minutes.`
        }
        actionLabel={stopping ? "Stop sending" : "Stop campaign"}
        icon={X}
        destructive
        busy={busy}
        onConfirm={() => {
          const c = stopFor;
          if (!c) return;
          start(async () => {
            const r = await cancelCampaignAction({ campaignId: c.id });
            setStopFor(null);
            if (!r.ok) {
              notify.error(r.error.message);
              return;
            }
            notify.success(stopping ? "Sending stopped" : "Campaign stopped", {
              action: { label: "Undo", onClick: () => resume(c) },
            });
            router.refresh();
          });
        }}
      />

      <ConfirmDialog
        open={!!dqFor}
        onOpenChange={(o) => !o && setDqFor(null)}
        title={`Disqualify ${dqFor?.silent ?? 0} silent ${dqFor?.silent === 1 ? words.lead : words.leads}?`}
        description={`They were sent "${dqFor?.name ?? ""}" over a week ago and never replied. They leave the open ${words.leads} list with the campaign as the reason; you can reopen any of them from ${words.Leads}.`}
        actionLabel={`Disqualify ${dqFor?.silent ?? 0}`}
        icon={CircleAlert}
        destructive
        busy={busy}
        onConfirm={() => {
          const c = dqFor;
          if (!c) return;
          start(async () => {
            const r = await disqualifySilentAction(c.id);
            setDqFor(null);
            if (!r.ok) {
              notify.error(r.error.message);
              return;
            }
            const n = r.data.disqualified;
            done(`${int(n)} ${n === 1 ? words.lead : words.leads} disqualified`);
          });
        }}
      />

      <ConfirmDialog
        open={!!testFor}
        onOpenChange={(o) => !o && setTestFor(null)}
        title="Send me a test"
        description={`The ${testFor ? CHANNEL_LABEL[testFor.channel] : ""} message as the first person in it gets it, marked as a test. Nobody else gets anything.`}
        actionLabel="Send test"
        busyLabel="Sending"
        icon={Send}
        busy={busy}
        actionDisabled={phone.trim().length < 9}
        onConfirm={() => testFor && sendTest(testFor, phone)}
      >
        <label className="mt-4 flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">Your phone number</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setPhoneError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && testFor && phone.trim().length >= 9) {
                e.preventDefault();
                sendTest(testFor, phone);
              }
            }}
            placeholder="097 123 4567"
            aria-invalid={!!phoneError}
            aria-describedby="test-phone-hint"
            className={cn(field, phoneError && "border-danger")}
          />
          <span
            id="test-phone-hint"
            className={cn("text-xs", phoneError ? "text-danger" : "text-mute")}
          >
            {phoneError ?? "Remembered on this device for your next test."}
          </span>
        </label>
      </ConfirmDialog>

      {follow && (
        <FollowUpDialog
          key={follow.c.id}
          c={follow.c}
          initial={follow.kind}
          sequences={sequences.filter((s) => s.active)}
          onClose={() => setFollow(null)}
        />
      )}
    </ActionsCtx.Provider>
  );
}

/**
 * Follow up the people a sent campaign reached who did not reply: a follow-up message (a new
 * campaign through the same guardrails, once the frequency cap lets it reach them), a sequence,
 * or (its author) one call per account or lead on their task list.
 */
function FollowUpDialog({
  c,
  initial,
  sequences,
  onClose,
}: {
  c: CampaignRow;
  initial: FollowUpKind | null;
  sequences: SequenceRow[];
  onClose: () => void;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const { now, rules } = useCampaigns();
  const words = useCampaignWords();
  const n = c.counts.noReply;
  const opensAt = capEndsAt(c.sentAt ?? c.at, rules.capDays);
  const messageOpen = +opensAt <= +now;
  const canSeq = sequences.length > 0;
  const options: {
    key: FollowUpKind;
    icon: typeof Send;
    title: string;
    text: string;
    off: boolean;
  }[] = [
    {
      key: "message",
      icon: Send,
      title: `Send them a follow-up ${c.channel === "email" ? "email" : "message"}`,
      text: messageOpen
        ? `A new ${CHANNEL_LABEL[c.channel]} campaign to the ${int(n)} who did not reply.`
        : `From ${whenText(opensAt, now, rules.timeZone, { lower: true })}: anyone messaged by a campaign in the last ${rules.capDays} days is held back until then.`,
      off: !messageOpen,
    },
    {
      key: "sequence",
      icon: Repeat,
      title: "Put them on a sequence",
      text: canSeq
        ? "Steps that run by themselves. Anyone who replies or opts out leaves."
        : "No sequence is switched on yet. Build one on the Sequences tab.",
      off: !canSeq,
    },
    {
      key: "calls",
      icon: Phone,
      title: "Add follow-up calls",
      text: c.can.calls
        ? `One call per ${words.account} or ${words.lead} on your task list, 50 at most.`
        : `Only ${firstName(c.createdBy)} can add calls, to their own task list.`,
      off: !c.can.calls,
    },
  ];
  const firstOpen = options.find((o) => !o.off)?.key ?? null;
  const [kind, setKind] = useState<FollowUpKind | null>(
    initial && !options.find((o) => o.key === initial)?.off ? initial : firstOpen,
  );
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [drafting, setDrafting] = useState(false);
  const [seqId, setSeqId] = useState(sequences[0]?.id ?? "");
  const [days, setDays] = useState(3);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const titled = c.channel !== "sms";

  useEffect(() => {
    let live = true;
    listComposerTemplatesAction({ channel: TEMPLATE_CHANNEL[c.channel] }).then((r) => {
      if (live && r.ok) setTemplates(r.data.templates);
    });
    return () => {
      live = false;
    };
  }, [c.channel]);

  async function draft() {
    setDrafting(true);
    const r = await draftMessageAction({
      playKey: null,
      channel: c.channel,
      goal: `A short, friendly follow-up to "${c.name}" for people who did not reply yet`,
      contactId: null,
    });
    setDrafting(false);
    if (!r.ok) {
      notify.error(r.error.message);
      return;
    }
    setSubject(r.data.subject);
    setBody(r.data.body);
    setTemplateId(null);
    setErrors({});
    if (!r.data.ai) notify.info("Brutus is not available, so this is the standard message to edit");
  }

  function submit() {
    if (!kind) return;
    start(async () => {
      if (kind === "message") {
        const r = await followUpCampaignAction({ campaignId: c.id, subject, body, templateId });
        if (!r.ok) {
          if (r.error.fields) setErrors(r.error.fields);
          else notify.error(r.error.message);
          return;
        }
        const o = r.data;
        notify.success(
          o.status === CampaignStatus.PENDING_APPROVAL
            ? `Follow-up waiting for approval, for ${int(o.queued)} ${words.aud(c.audience, o.queued)}`
            : o.status === CampaignStatus.SCHEDULED && o.scheduledAt
              ? `Follow-up booked: it goes ${whenIn(o.scheduledAt, new Date(), rules.timeZone)}`
              : `Follow-up going out to ${int(o.sent + o.queued)} ${words.aud(c.audience, o.sent + o.queued)}`,
        );
      } else if (kind === "sequence") {
        const r = await followUpSequenceAction({ campaignId: c.id, sequenceId: seqId });
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        const name = sequences.find((s) => s.id === seqId)?.name ?? "the sequence";
        notify.success(
          `${int(r.data.enrolled)} added to ${name}${
            r.data.skipped ? `; ${int(r.data.skipped)} already on a sequence` : ""
          }`,
        );
      } else {
        const r = await followUpTasksAction(c.id, days);
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        notify.success(
          `${int(r.data.created)} follow-up ${plural(r.data.created, "call", "calls")} added, due ${fmt.day(r.data.due)}`,
        );
      }
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="bg-card text-ink max-h-[calc(100dvh-24px)] w-[min(600px,calc(100vw-24px))] max-w-none gap-0 overflow-y-auto rounded-[28px] border-0 p-6 sm:max-w-none">
        <DialogTitle className="pr-10 text-xl font-semibold">
          Follow up the {int(n)} who did not reply
        </DialogTitle>
        <DialogDescription className="text-mute mt-1 text-sm">
          From &ldquo;{c.name}&rdquo;. Anyone who replied or opted out is left out.
        </DialogDescription>

        <div role="radiogroup" aria-label="How to follow up" className="mt-5 flex flex-col gap-2">
          {options.map((o) => {
            const on = kind === o.key;
            return (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={o.off}
                onClick={() => setKind(o.key)}
                className={cn(
                  "grid grid-cols-[40px_minmax(0,1fr)] items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors",
                  on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  o.off && "hover:bg-soft cursor-not-allowed opacity-60",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-10 place-items-center rounded-full",
                    on ? "bg-shell text-ink" : "bg-card",
                  )}
                >
                  <o.icon className="size-[18px]" />
                </span>
                <span className="min-w-0">
                  <b className="block text-sm font-semibold">{o.title}</b>
                  <small className={cn("block text-xs", on ? "opacity-80" : "text-mute")}>
                    {o.text}
                  </small>
                </span>
              </button>
            );
          })}
        </div>

        {kind === "message" && (
          <div className="mt-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {templates.length > 0 && (
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="sr-only">Use a saved template</span>
                  <select
                    value=""
                    onChange={(e) => {
                      const t = templates.find((x) => x.id === e.target.value);
                      if (!t) return;
                      setSubject(t.subject ?? "");
                      setBody(t.body);
                      setTemplateId(t.id);
                      setErrors({});
                    }}
                    className="bg-soft h-[34px] rounded-full px-3 text-[13px] font-semibold"
                  >
                    <option value="">Use a saved template…</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <AppButton
                type="button"
                variant="tertiary"
                size="sm"
                icon={Sparkles}
                loading={drafting}
                onClick={draft}
              >
                {body.trim() ? "Draft again with Brutus" : "Draft with Brutus"}
              </AppButton>
            </div>
            {titled && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[13px] font-semibold">
                  {c.channel === "email" ? "Subject" : "Title"}
                </span>
                <input
                  value={subject}
                  maxLength={200}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setErrors((x) => ({ ...x, subject: "" }));
                  }}
                  aria-invalid={!!errors.subject}
                  className={cn(field, errors.subject && "border-danger")}
                />
                {errors.subject && <span className="text-danger text-xs">{errors.subject}</span>}
              </label>
            )}
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold">Message</span>
              <textarea
                value={body}
                rows={6}
                maxLength={10_000}
                onChange={(e) => {
                  setBody(e.target.value);
                  setTemplateId(null);
                  setErrors((x) => ({ ...x, body: "" }));
                }}
                placeholder="Hi {{contact_first_name}}, following up on my last message..."
                aria-invalid={!!errors.body}
                className={cn(field, "resize-y leading-relaxed", errors.body && "border-danger")}
              />
              {errors.body && <span className="text-danger text-xs">{errors.body}</span>}
            </label>
            <p className="text-mute text-xs leading-normal">
              It goes as a new campaign, &ldquo;Follow-up: {c.name}&rdquo;, with the usual rules:
              quiet hours, the daily limit and, for big sends, approval.
            </p>
          </div>
        )}

        {kind === "sequence" && (
          <label className="mt-5 flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">Sequence</span>
            <select value={seqId} onChange={(e) => setSeqId(e.target.value)} className={field}>
              {sequences.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.steps.length} {plural(s.steps.length, "step", "steps")})
                </option>
              ))}
            </select>
            <span className="text-mute text-xs">Anyone already on a sequence is left out.</span>
          </label>
        )}

        {kind === "calls" && (
          <label className="mt-5 flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">Due in</span>
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className={field}
            >
              {[1, 2, 3, 5, 10].map((d) => (
                <option key={d} value={d}>
                  {d} working {plural(d, "day", "days")}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <AppButton variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </AppButton>
          <AppButton
            icon={kind === "calls" ? ListChecks : kind === "sequence" ? Repeat : Send}
            loading={busy}
            disabled={
              !kind || (kind === "message" && !body.trim()) || (kind === "sequence" && !seqId)
            }
            onClick={submit}
          >
            {kind === "calls"
              ? "Add calls"
              : kind === "sequence"
                ? "Add to sequence"
                : "Send follow-up"}
          </AppButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
