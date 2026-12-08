"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Loader2, RotateCw, Send } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import {
  getLeadConversationAction,
  listAccountConversationsAction,
  replyToLeadAction,
  retryLeadMessageAction,
} from "@/modules/leadgen/conversations/actions";
import { deliveryState, isThreadChannel } from "@/modules/leadgen/conversations/service";
import {
  REPLY_MAX,
  THREAD_CHANNEL_LABEL,
  THREAD_POLL_MS,
  type ConversationView,
  type DeliveryState,
  type ThreadMessage,
} from "@/modules/leadgen/conversations/types";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: ConversationView };

/** A reply shown at once while it is being sent. */
type Pending = { key: string; body: string; channel: ConversationView["channel"] };

const STATE_LABEL: Record<DeliveryState, string> = {
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
};

function channelName(c: ThreadMessage["channel"]): string {
  return isThreadChannel(c) ? THREAD_CHANNEL_LABEL[c] : CHANNEL_LABEL[c];
}

/**
 * A lead's conversation (E13-47): the whole thread from every channel in time order, and a reply
 * box that sends in the channel the person last used. Loads by itself and asks for new messages
 * every few seconds while open, so a drawer only has to place it.
 */
export function ConversationPanel({
  leadId,
  title = "Conversation",
}: {
  leadId: string;
  title?: string;
}) {
  const fmt = useFormat();
  const [state, setState] = useState<State>({ status: "loading" });
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, start] = useTransition();
  const latest = useRef(0);
  const endRef = useRef<HTMLLIElement>(null);
  const count = state.status === "ready" ? state.data.messages.length : 0;

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getLeadConversationAction({ leadId }).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [leadId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, THREAD_POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [count, pending]);

  function send(template: boolean) {
    const data = state.status === "ready" ? state.data : null;
    if (!data) return;
    const text =
      template && data.window && !data.window.open ? (data.window.template ?? "") : body.trim();
    if (!text) {
      setError("Write a message first.");
      return;
    }
    setError(null);
    setPending({ key: `p-${Date.now()}`, body: text, channel: data.channel });
    start(async () => {
      const res = await replyToLeadAction({ leadId, body: template ? "" : text, template });
      setPending(null);
      if (!res.ok) {
        setError(res.error.fields?.body ?? res.error.message);
        notify.error(res.error.message);
      } else {
        if (!template) setBody("");
        if (res.data.state === "failed") notify.error(res.data.error ?? "The message didn't send.");
        else notify.success("Reply sent");
      }
      await load();
    });
  }

  function retry(messageId: string) {
    start(async () => {
      const res = await retryLeadMessageAction({ messageId });
      if (!res.ok) notify.error(res.error.message);
      else if (res.data.state === "failed") notify.error(res.data.error ?? "It failed again.");
      else notify.success("Sent");
      await load();
    });
  }

  const data = state.status === "ready" ? state.data : null;
  const headingId = `conversation-h-${leadId}`;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2.5">
      <h3 id={headingId} className="text-[15px] font-semibold">
        {title}
        {data && <span className="text-mute font-normal"> ({data.messages.length})</span>}
      </h3>

      {state.status === "loading" ? (
        <p className="text-mute flex items-center gap-2 text-sm" aria-live="polite">
          <Loader2 aria-hidden className="size-4 animate-spin" /> Loading the conversation…
        </p>
      ) : state.status === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-danger">The conversation didn&apos;t load.</span>
          <AppButton size="sm" variant="tertiary" icon={RotateCw} onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      ) : (
        <>
          {data!.messages.length === 0 && !pending ? (
            <p className="text-mute text-sm">
              No messages yet. When they write on WhatsApp, Messenger, Instagram, SMS or email it
              shows here.
            </p>
          ) : (
            <ol
              aria-label={`Messages with ${data!.contactName || data!.company}`}
              aria-live="polite"
              className="flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-1"
            >
              {data!.messages.map((m) => {
                const out = m.direction === "OUT";
                const st = out ? deliveryState(m.status) : null;
                return (
                  <li
                    key={m.id}
                    className={cn(
                      "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm",
                      out ? "bg-ink text-shell self-end" : "bg-soft self-start",
                    )}
                  >
                    <p className="break-words whitespace-pre-line">{m.body}</p>
                    <p className={cn("mt-1 text-xs", out ? "opacity-70" : "text-mute")}>
                      {out
                        ? m.automatic
                          ? "Automatic reply"
                          : (m.sentBy ?? "From us")
                        : "From them"}{" "}
                      · {channelName(m.channel)} · {fmt.dateTime(m.sentAt)}
                      {st && <> · {STATE_LABEL[st]}</>}
                    </p>
                    {st === "failed" && data!.canReply && (
                      <AppButton
                        size="sm"
                        variant="tertiary"
                        icon={RotateCw}
                        className="text-ink mt-1.5"
                        disabled={busy}
                        onClick={() => retry(m.id)}
                      >
                        Retry
                      </AppButton>
                    )}
                  </li>
                );
              })}
              {pending && (
                <li className="bg-ink text-shell max-w-[88%] self-end rounded-2xl px-3.5 py-2.5 text-sm opacity-80">
                  <p className="break-words whitespace-pre-line">{pending.body}</p>
                  <p className="mt-1 text-xs opacity-70">
                    {pending.channel ? THREAD_CHANNEL_LABEL[pending.channel] : ""} · Sending
                  </p>
                </li>
              )}
              <li ref={endRef} aria-hidden className="h-0" />
            </ol>
          )}

          <Composer
            data={data!}
            body={body}
            error={error}
            busy={busy}
            onBody={(v) => {
              setBody(v);
              setError(null);
            }}
            onSend={send}
          />
        </>
      )}
    </section>
  );
}

function Composer({
  data,
  body,
  error,
  busy,
  onBody,
  onSend,
}: {
  data: ConversationView;
  body: string;
  error: string | null;
  busy: boolean;
  onBody: (v: string) => void;
  onSend: (template: boolean) => void;
}) {
  const fmt = useFormat();
  if (data.blocked) {
    return (
      <p className="border-line text-mute rounded-2xl border px-4 py-3 text-sm" role="note">
        {data.blocked}
      </p>
    );
  }
  if (!data.channel || !data.window) return null;
  const label = THREAD_CHANNEL_LABEL[data.channel];
  if (!data.window.open) {
    return (
      <div
        className="border-line flex flex-col gap-2.5 rounded-2xl border px-4 py-3 text-sm"
        role="note"
      >
        <p>{data.window.reason}</p>
        {data.window.template && (
          <>
            <blockquote className="border-ink/30 border-l-2 pl-3 break-words">
              {data.window.template}
            </blockquote>
            <div>
              <AppButton size="sm" icon={Send} loading={busy} onClick={() => onSend(true)}>
                Send the approved template
              </AppButton>
            </div>
          </>
        )}
      </div>
    );
  }
  const inputId = `reply-${data.leadId}`;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSend(false);
      }}
      className="flex flex-col gap-1.5"
      aria-label="Reply"
    >
      <label htmlFor={inputId} className="text-[13px] font-semibold">
        Reply on {label}
        {data.window.closesAt && (
          <span className="text-mute font-normal">
            {" "}
            (open until {fmt.dateTime(data.window.closesAt)})
          </span>
        )}
      </label>
      <textarea
        id={inputId}
        value={body}
        maxLength={REPLY_MAX}
        rows={3}
        onChange={(e) => onBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSend(false);
          }
        }}
        aria-invalid={!!error}
        aria-describedby={error ? `${inputId}-error` : `${inputId}-hint`}
        placeholder={`Write to them on ${label}`}
        className={cn(
          "bg-soft focus:border-ink focus:bg-card w-full rounded-2xl border-[1.5px] border-transparent px-4 py-3 text-sm outline-none",
          error && "border-danger",
        )}
      />
      {error ? (
        <span id={`${inputId}-error`} className="text-danger pl-1 text-xs">
          {error}
        </span>
      ) : (
        <span id={`${inputId}-hint`} className="text-mute pl-1 text-xs">
          Ctrl+Enter sends. A reply from you stops the automatic qualify questions.
        </span>
      )}
      <div className="flex items-center justify-end gap-2">
        <Pill>{label}</Pill>
        <AppButton type="submit" size="sm" icon={Send} loading={busy} disabled={!body.trim()}>
          Send
        </AppButton>
      </div>
    </form>
  );
}

/** The conversations of the leads that became this account, on its timeline (E13-47). */
export function AccountConversations({ accountId }: { accountId: string }) {
  const [leads, setLeads] = useState<
    { id: string; company: string; contactName: string }[] | "loading" | "error"
  >("loading");
  const load = useCallback(async () => {
    setLeads("loading");
    const res = await listAccountConversationsAction({ accountId }).catch(() => null);
    setLeads(res?.ok ? res.data : "error");
  }, [accountId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (leads === "loading") return null;
  if (leads === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-danger">The lead conversations didn&apos;t load.</span>
        <AppButton size="sm" variant="tertiary" icon={RotateCw} onClick={() => void load()}>
          Try again
        </AppButton>
      </div>
    );
  }
  if (leads.length === 0) return null;
  return (
    <div className="mt-6 flex flex-col gap-6">
      {leads.map((l) => (
        <ConversationPanel
          key={l.id}
          leadId={l.id}
          title={`Conversation with ${l.contactName || l.company}`}
        />
      ))}
    </div>
  );
}
