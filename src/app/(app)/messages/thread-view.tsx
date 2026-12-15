"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUp,
  Info,
  Mail,
  MessageCircle,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { cn } from "@/lib/utils";
import { nextStepTaskAction, replyAssistAction } from "@/modules/campaigns/actions";
import type { ReplyAssist } from "@/modules/campaigns/replies";
import { markReplyingAction } from "@/modules/inbox/actions";
import { PRESENCE_POLL_MS } from "@/modules/inbox/service";
import type { Person, ThreadInbox } from "@/modules/inbox/types";
import { retryMessageAction, sendMessageAction } from "@/modules/messages/actions";
import { smsCounter, unavailableReason } from "@/modules/messages/service";
import { draftReplyAction } from "@/modules/replydraft/actions";
import {
  CHANNEL_LABEL,
  EMAIL_BODY_MAX,
  EMAIL_SUBJECT_MAX,
  MESSAGE_CHANNELS,
  SMS_MAX,
  STATUS_LABEL,
  WHATSAPP_MAX,
  WHATSAPP_TITLE_MAX,
  type DraftSource,
  type MessageChannel,
  type Thread,
  type ThreadMessage,
} from "@/modules/messages/types";

import { InboxBar } from "./inbox-bar";

export const CHANNEL_ICON: Record<MessageChannel, LucideIcon> = {
  sms: MessageSquare,
  email: Mail,
  whatsapp: MessageCircle,
};

const BODY_MAX: Record<MessageChannel, number> = {
  sms: SMS_MAX,
  email: EMAIL_BODY_MAX,
  whatsapp: WHATSAPP_MAX,
};

export type Draft = {
  channel: MessageChannel | null;
  subject: string;
  title: string;
  body: string;
  /** E16-03: set while the text in the box started as a Brutus draft. */
  brutus?: { ai: boolean; note: string | null; sources: DraftSource[] } | null;
};

type FieldKey = "body" | "subject" | "title";

/** Drafts survive switching conversations (kept per contact for this browser tab). */
const drafts = new Map<string, Draft>();

/** One conversation: header, the messages with day chips, and the composer. */
export function ThreadView({
  thread,
  inbox,
  canSend,
  focusComposer,
  onBack,
  onInfo,
  onSent,
}: {
  thread: Thread;
  /** E14-09: who has the conversation, its status and the customer's wait. */
  inbox: ThreadInbox | null;
  canSend: boolean;
  /** Put the cursor in the message box (a conversation opened from New message). */
  focusComposer: boolean;
  onBack: () => void;
  /** Opens the account panel; shown below 1280px where the panel is not a column. */
  onInfo: () => void;
  onSent: () => void;
}) {
  const fmt = useFormat();
  const dayKey = (d: Date) => fmt.weekday(d);
  const { contact, messages } = thread;
  const scroller = useRef<HTMLDivElement>(null);
  const lastId = messages.at(-1)?.id;

  // Keep the newest message in view when the thread opens or a message arrives.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-line flex items-center gap-3 border-b px-4 py-3 md:px-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors md:hidden"
        >
          <ArrowLeft className="size-4" />
        </button>
        <EntityAvatar name={contact.name} size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] leading-tight font-semibold">{contact.name}</h2>
          <p className="text-mute truncate text-[13px]">
            {contact.title ? `${contact.title} · ` : ""}
            {contact.accountName}
          </p>
        </div>
        <button
          type="button"
          onClick={onInfo}
          aria-label="Account details"
          className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors xl:hidden"
        >
          <Info className="size-4" />
        </button>
      </header>
      {inbox && <InboxBar inbox={inbox} now={new Date()} onChanged={onSent} />}

      <div
        ref={scroller}
        role="log"
        aria-label={`Messages with ${contact.name}`}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-4 md:px-5"
      >
        {messages.length === 0 ? (
          <p className="text-mute m-auto max-w-[320px] text-center text-sm">
            No messages with {contact.name} yet. Write the first one below.
          </p>
        ) : (
          messages.map((m, i) => {
            const day = dayKey(m.at);
            const newDay = i === 0 || dayKey(messages[i - 1]!.at) !== day;
            return (
              <div key={m.id} className="flex flex-col gap-2">
                {newDay && (
                  <span className="bg-soft text-mute mx-auto my-1 rounded-full px-3 py-1 text-xs font-medium">
                    {day}
                  </span>
                )}
                <Bubble message={m} canSend={canSend} onRetried={onSent} />
              </div>
            );
          })
        )}
      </div>

      {canSend ? (
        <Composer
          thread={thread}
          replying={inbox?.replying ?? null}
          autoFocus={focusComposer}
          onSent={onSent}
        />
      ) : (
        <p className="border-line text-mute border-t px-5 py-4 text-[13px]">
          Your role can read messages but not send them.
        </p>
      )}
    </div>
  );
}

function Bubble({
  message: m,
  canSend,
  onRetried,
}: {
  message: ThreadMessage;
  canSend: boolean;
  onRetried: () => void;
}) {
  const fmt = useFormat();
  const [pending, start] = useTransition();
  const out = m.direction === "out";
  const failed = m.status === "FAILED";
  const Icon = CHANNEL_ICON[m.channel];

  const retry = () =>
    start(async () => {
      const r = await retryMessageAction(m.id);
      if (!r.ok) notify.error(r.error.message);
      else if (r.data.status === "FAILED")
        notify.error(r.data.error ?? "The message failed again.");
      else notify.success(`${CHANNEL_LABEL[m.channel]} sent again`);
      onRetried();
    });

  return (
    <div
      data-message=""
      data-direction={m.direction}
      className={cn(
        "flex max-w-[78%] flex-col gap-1",
        out ? "items-end self-end" : "items-start self-start",
      )}
    >
      <div
        className={cn(
          "min-w-0 rounded-[18px] px-3.5 py-2.5 text-sm leading-normal [overflow-wrap:anywhere] whitespace-pre-wrap",
          out ? "bg-ink text-shell rounded-br-md" : "bg-soft rounded-bl-md",
          failed && "outline-danger outline-2 outline-offset-2",
        )}
      >
        {m.subject && <span className="mb-0.5 block font-semibold">{m.subject}</span>}
        {m.body}
      </div>
      <span className="text-mute flex flex-wrap items-center gap-1.5 text-xs">
        <Icon aria-hidden className="size-3" />
        <span className="sr-only">{CHANNEL_LABEL[m.channel]},</span>
        {fmt.time(m.at)}
        {out && m.status && (
          <span className={cn(failed && "text-danger font-semibold")}>
            · {STATUS_LABEL[m.status]}
          </span>
        )}
        {m.brutusDraft && (
          <span className="inline-flex items-center gap-1">
            · <Sparkles aria-hidden className="size-3" />
            Drafted with Brutus
          </span>
        )}
        {failed && canSend && (
          <button
            type="button"
            onClick={retry}
            disabled={pending}
            className="text-danger font-semibold underline underline-offset-2 disabled:opacity-50"
          >
            {pending ? "Retrying" : "Retry"}
          </button>
        )}
      </span>
      {failed && m.error && <span className="text-danger max-w-full text-xs">{m.error}</span>}
      {m.brutusDraft && m.sources.length > 0 && (
        <span className="text-mute max-w-full text-xs">
          From: <SourceLinks sources={m.sources} />
        </span>
      )}
    </div>
  );
}

function Composer({
  thread,
  replying,
  autoFocus,
  onSent,
}: {
  thread: Thread;
  /** E14-09: someone else writing a reply here when the page loaded. */
  replying: Person | null;
  autoFocus: boolean;
  onSent: () => void;
}) {
  const { contact } = thread;
  const available = contact.channels;
  const reason = unavailableReason(available);
  const [draft, setDraftState] = useState<Draft>(
    () =>
      drafts.get(contact.id) ?? {
        channel: thread.defaultChannel,
        subject: "",
        title: "",
        body: "",
      },
  );
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [pending, start] = useTransition();
  const [drafting, startDraft] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const channel = draft.channel && available[draft.channel] ? draft.channel : thread.defaultChannel;

  useEffect(() => {
    if (autoFocus) bodyRef.current?.focus();
  }, [autoFocus]);

  const setDraft = (patch: Partial<Draft>) => {
    setDraftState((d) => {
      const next = { ...d, ...patch };
      drafts.set(contact.id, next);
      return next;
    });
    setErrors((e) => {
      const keys = Object.keys(patch) as FieldKey[];
      if (!keys.some((k) => e[k])) return e;
      const rest = { ...e };
      for (const k of keys) delete rest[k];
      return rest;
    });
  };

  // E14-09: say "I am writing" while the box has text, and hear who else is. Polled.
  const typing = draft.body.trim().length > 0;
  const [other, setOther] = useState<Person | null>(replying);
  const [confirmSend, setConfirmSend] = useState(false);
  useEffect(() => setOther(replying), [replying]);
  useEffect(() => {
    let stopped = false;
    const beat = () => {
      if (document.visibilityState !== "visible") return;
      void markReplyingAction(contact.id, typing)
        .then((r) => {
          if (!stopped && r.ok) setOther(r.data.replying);
        })
        .catch(() => undefined);
    };
    beat();
    const t = setInterval(beat, PRESENCE_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [contact.id, typing]);
  // Leaving the conversation with a draft in the box clears the mark.
  useEffect(
    () => () => {
      void markReplyingAction(contact.id, false).catch(() => undefined);
    },
    [contact.id],
  );

  const send = (confirmed = false) => {
    if (!channel || pending) return;
    const missing: Partial<Record<FieldKey, string>> = {};
    if (channel === "email" && !draft.subject.trim()) missing.subject = "Add a subject.";
    if (channel === "whatsapp" && !draft.title.trim()) missing.title = "Add a title.";
    if (!draft.body.trim()) missing.body = "Write a message first.";
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    // Someone else is writing a reply here: ask before sending a second one.
    if (other && !confirmed) {
      setConfirmSend(true);
      return;
    }
    setConfirmSend(false);
    // A text Brutus drafted is marked on the sent message with its sources; a template or the
    // holding reply it fell back to is not.
    const mark = draft.brutus?.ai ? { brutusDraft: true, sources: draft.brutus.sources } : {};
    const input =
      channel === "email"
        ? { channel, contactId: contact.id, subject: draft.subject, body: draft.body, ...mark }
        : channel === "whatsapp"
          ? { channel, contactId: contact.id, title: draft.title, body: draft.body, ...mark }
          : { channel, contactId: contact.id, body: draft.body, ...mark };
    start(async () => {
      const r = await sendMessageAction(input);
      if (!r.ok) {
        const fields = r.error.fields ?? {};
        const next: Partial<Record<FieldKey, string>> = {};
        for (const k of ["body", "subject", "title"] as const) if (fields[k]) next[k] = fields[k];
        if (Object.keys(next).length) setErrors(next);
        else notify.error(r.error.message);
        return;
      }
      const cleared: Draft = { channel, subject: "", title: "", body: "", brutus: null };
      drafts.set(contact.id, cleared);
      setDraftState(cleared);
      if (r.data.status === "FAILED") {
        notify.error(
          `${CHANNEL_LABEL[channel]} failed: ${r.data.error ?? "the provider refused it"}. Retry from the thread.`,
        );
      } else {
        notify.success(`${CHANNEL_LABEL[channel]} sent to ${contact.name}`);
      }
      onSent();
      bodyRef.current?.focus();
    });
  };

  const askBrutus = () => {
    if (!channel || drafting) return;
    startDraft(async () => {
      const r = await draftReplyAction({
        contactId: contact.id,
        channel,
        regenerate: Boolean(draft.brutus),
      }).catch(() => null);
      if (!r?.ok) {
        notify.error((r && !r.ok && r.error.message) || "Brutus could not draft that. Try again.");
        return;
      }
      const d = r.data;
      setDraft({
        body: d.body,
        ...(channel === "email" && d.subject ? { subject: d.subject } : {}),
        ...(channel === "whatsapp" && d.subject ? { title: d.subject } : {}),
        brutus: { ai: d.ai, note: d.note, sources: d.sources },
      });
      bodyRef.current?.focus();
    });
  };

  if (!channel) {
    return (
      <p className="border-line text-mute border-t px-5 py-4 text-[13px]">
        {reason ?? "This contact cannot receive messages."}
      </p>
    );
  }

  const body = draft.body;
  const hint =
    channel === "sms"
      ? `${smsCounter(body.length)} · sent by SMS through BalloAds`
      : channel === "whatsapp"
        ? `${body.length} / ${WHATSAPP_MAX} · BalloAds fits it to an approved template`
        : "Sent from the CRM address through BalloAds";
  // Every missing field in one line: "Add a subject and write a message first."
  const problems = [errors.subject, errors.title, errors.body].filter((e): e is string => !!e);
  const firstError = problems.length
    ? problems
        .map((e, i) => {
          const t = e.replace(/\.$/, "");
          return i === 0 ? t : t.charAt(0).toLowerCase() + t.slice(1);
        })
        .join(" and ") + "."
    : undefined;
  const field =
    "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";

  const lastIn = thread.messages.at(-1)?.direction === "in";

  return (
    <form
      className="border-line flex flex-col gap-2.5 border-t px-4 py-3 md:px-5"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      aria-label={`Message ${contact.name}`}
    >
      {other && (
        <p
          role="status"
          data-testid="replying-note"
          className="bg-soft rounded-2xl px-3.5 py-2 text-[13px] font-semibold"
        >
          {other.name} is writing a reply to this conversation.
        </p>
      )}
      <ConfirmDialog
        open={confirmSend}
        onOpenChange={setConfirmSend}
        title="Send anyway?"
        description={`${other?.name ?? "Someone else"} is writing a reply to ${contact.name} right now. Sending yours too may give the customer two answers.`}
        actionLabel="Send anyway"
        busy={pending}
        onConfirm={() => send(true)}
      />
      {lastIn && (
        <ReplyHelp
          key={thread.messages.at(-1)?.id}
          contactId={contact.id}
          onUse={(text) => {
            setDraft({ body: text, brutus: null });
            bodyRef.current?.focus();
          }}
        />
      )}
      <div role="radiogroup" aria-label="Channel" className="flex flex-wrap items-center gap-1.5">
        {MESSAGE_CHANNELS.map((c) => {
          const on = c === channel;
          const off = !available[c];
          const Icon = CHANNEL_ICON[c];
          return (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={off || undefined}
              disabled={off}
              title={off ? (reason ?? undefined) : undefined}
              onClick={() => setDraft({ channel: c })}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
                on ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
                off && "cursor-not-allowed opacity-40 hover:bg-transparent",
              )}
            >
              <Icon aria-hidden className="size-3.5" />
              {CHANNEL_LABEL[c]}
            </button>
          );
        })}
        {thread.canDraft && (
          <button
            type="button"
            onClick={askBrutus}
            disabled={drafting}
            aria-busy={drafting || undefined}
            className="border-line hover:bg-soft ml-auto inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <Sparkles aria-hidden className={cn("size-3.5", drafting && "animate-pulse")} />
            {drafting ? "Brutus is drafting" : draft.brutus ? "Draft again" : "Draft with Brutus"}
          </button>
        )}
      </div>
      {reason && <p className="text-mute text-xs">{reason}</p>}
      {!thread.canDraft && (
        <p className="text-mute text-xs">
          {contact.name} is on the do-not-contact list, so Brutus does not draft to them.
        </p>
      )}

      {channel === "email" && (
        <input
          aria-label="Subject"
          placeholder="Subject"
          value={draft.subject}
          maxLength={EMAIL_SUBJECT_MAX}
          aria-invalid={!!errors.subject || undefined}
          onChange={(e) => setDraft({ subject: e.target.value })}
          className={cn(field, errors.subject && "border-danger")}
        />
      )}
      {channel === "whatsapp" && (
        <input
          aria-label="Title"
          placeholder="Title (the WhatsApp header)"
          value={draft.title}
          maxLength={WHATSAPP_TITLE_MAX}
          aria-invalid={!!errors.title || undefined}
          onChange={(e) => setDraft({ title: e.target.value })}
          className={cn(field, errors.title && "border-danger")}
        />
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={bodyRef}
          aria-label="Message"
          placeholder={`Write ${channel === "email" ? "an email" : `a ${CHANNEL_LABEL[channel]} message`}`}
          rows={2}
          value={body}
          maxLength={BODY_MAX[channel]}
          aria-invalid={!!errors.body || undefined}
          aria-describedby="composer-hint"
          onChange={(e) =>
            setDraft(
              e.target.value.trim()
                ? { body: e.target.value }
                : { body: e.target.value, brutus: null },
            )
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            }
          }}
          className={cn(field, "max-h-48 min-h-[44px] resize-y", errors.body && "border-danger")}
        />
        <button
          type="submit"
          aria-label={pending ? "Sending" : `Send ${CHANNEL_LABEL[channel]}`}
          disabled={pending}
          className="bg-signal text-signal-fg grid size-11 shrink-0 place-items-center rounded-full transition-[transform,opacity] hover:opacity-90 active:scale-[0.95] disabled:opacity-50"
        >
          <ArrowUp className={cn("size-5", pending && "animate-pulse")} strokeWidth={2.4} />
        </button>
      </div>
      {draft.brutus && (
        <div
          role="status"
          aria-label="About this draft"
          className="bg-soft flex flex-col gap-1 rounded-2xl px-3.5 py-2.5 text-xs"
        >
          <p className="flex items-start gap-1.5">
            <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {draft.brutus.note ??
                "Brutus drafted this. Read it and change what you need: nothing is sent until you press Send."}
            </span>
          </p>
          {draft.brutus.ai && (
            <p className="text-mute pl-5">
              {draft.brutus.sources.length > 0 ? (
                <>
                  Written from: <SourceLinks sources={draft.brutus.sources} />
                </>
              ) : (
                "Written from the conversation and the record only: no product sheet or card was used."
              )}
            </p>
          )}
        </div>
      )}
      <p
        id="composer-hint"
        aria-live="polite"
        className={cn(
          "flex items-center gap-1.5 text-xs",
          firstError ? "text-danger" : "text-mute",
        )}
      >
        {firstError && <AlertCircle aria-hidden className="size-3.5" />}
        {firstError ?? hint}
        {!firstError && <span className="ml-auto hidden md:inline">Ctrl or ⌘ + Enter to send</span>}
      </p>
    </form>
  );
}

/**
 * Help with the latest reply: what kind of reply it is, the next steps (one click makes the
 * task) and a suggested answer to put in the box. Loads after the conversation opens.
 */
function ReplyHelp({ contactId, onUse }: { contactId: string; onUse: (text: string) => void }) {
  const [help, setHelp] = useState<ReplyAssist | null | "loading" | "error">("loading");
  const [made, setMade] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    replyAssistAction(contactId).then((r) => {
      if (live) setHelp(r.ok ? r.data : "error");
    });
    return () => {
      live = false;
    };
  }, [contactId]);
  if (help === null || help === "error") return null;
  if (help === "loading") return <p className="text-mute text-xs">Brutus is reading the reply…</p>;
  return (
    <section aria-label="Reply help" className="bg-soft flex flex-col gap-2 rounded-2xl p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Sparkles aria-hidden className="size-3.5" />
        <span className="font-semibold">{help.labelText}</span>
        {help.steps
          .filter((s) => s.task)
          .map((s) => (
            <button
              key={s.key}
              type="button"
              disabled={made.has(s.key)}
              onClick={async () => {
                const r = await nextStepTaskAction({ contactId, label: help.label, step: s.key });
                if (!r.ok) {
                  notify.error(r.error.message);
                  return;
                }
                setMade((m) => new Set(m).add(s.key));
                notify.success("Task added");
              }}
              className="border-line bg-card hover:bg-shell h-7 rounded-full border px-2.5 font-semibold disabled:opacity-50"
            >
              {made.has(s.key) ? `${s.label}: added` : s.label}
            </button>
          ))}
      </div>
      {help.label !== "UNSUBSCRIBE" && (
        <div className="flex items-start gap-2">
          <p className="flex-1 text-sm">{help.suggestedReply}</p>
          <button
            type="button"
            onClick={() => onUse(help.suggestedReply)}
            className="text-ink shrink-0 text-xs font-semibold underline"
          >
            Use this
          </button>
        </div>
      )}
      {help.label === "UNSUBSCRIBE" && (
        <p className="text-mute text-xs">
          A STOP reply puts them on the do-not-contact list automatically.
        </p>
      )}
    </section>
  );
}

/** The sheets and cards a draft was written from, as links. */
function SourceLinks({ sources }: { sources: DraftSource[] }) {
  return (
    <>
      {sources.map((src, i) => (
        <span key={`${src.href}:${src.label}`}>
          {i > 0 && ", "}
          <Link href={src.href} className="text-ink font-semibold underline underline-offset-2">
            {src.label}
          </Link>
        </span>
      ))}
    </>
  );
}
