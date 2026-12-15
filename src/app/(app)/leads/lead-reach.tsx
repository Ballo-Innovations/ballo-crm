"use client";

import { useCallback, useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mail, MessageCircle, MessageSquare, Phone, Send, Sparkles } from "lucide-react";

import { CallDialog } from "@/components/calls/call-dialog";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import {
  draftLeadMessageAction,
  leadThreadAction,
  sendBulkAction,
} from "@/modules/messages/actions";
import type { LeadThread } from "@/modules/messages/lead-reach";
import type { MessageChannel } from "@/modules/messages/types";

const CHANNELS: { key: MessageChannel; label: string; icon: typeof Mail }[] = [
  { key: "sms", label: "SMS", icon: MessageSquare },
  { key: "email", label: "Email", icon: Mail },
  { key: "whatsapp", label: "WhatsApp", icon: MessageCircle },
];
const field =
  "bg-soft focus:border-ink focus:bg-card w-full border-[1.5px] border-transparent px-4 py-2.5 text-sm outline-none";

/**
 * Leads drawer, Reach out: call the lead, or message them by SMS, email or WhatsApp from here,
 * with a message Brutus drafts for where the lead is, and the conversation so far. Sending checks
 * the do-not-contact list, is audited, and moves a New lead to Contacted.
 */
export function LeadReach({ leadId }: { leadId: string }) {
  const id = useId();
  const router = useRouter();
  const fmt = useFormat();
  const [thread, setThread] = useState<LeadThread | "error" | null>(null);
  const [channel, setChannel] = useState<MessageChannel | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [sending, startSend] = useTransition();
  const [calling, setCalling] = useState(false);

  const load = useCallback(async () => {
    const res = await leadThreadAction(leadId);
    if (!res.ok) return setThread("error");
    setThread(res.data);
    setChannel((c) => c ?? CHANNELS.find((ch) => res.data.channels[ch.key])?.key ?? null);
  }, [leadId]);

  useEffect(() => {
    void load();
  }, [load]);

  const draft = async (regenerate = false) => {
    if (!channel) return;
    setDrafting(true);
    const res = await draftLeadMessageAction({ leadId, channel, regenerate });
    setDrafting(false);
    if (!res.ok) return void notify.error(res.error.message);
    setSubject(res.data.subject);
    setBody(res.data.body);
    if (!res.data.ai) notify.info("Brutus isn't available, so this is a starter message. Edit it.");
  };

  const send = () =>
    startSend(async () => {
      if (!channel) return;
      const res = await sendBulkAction(
        channel === "sms"
          ? { channel, audience: "leads", ids: [leadId], body }
          : channel === "email"
            ? { channel, audience: "leads", ids: [leadId], subject, body }
            : { channel, audience: "leads", ids: [leadId], title: subject, body },
      );
      if (!res.ok) return void notify.error(res.error.fields?.body ?? res.error.message);
      const r = res.data.results[0];
      if (!r || r.status === "SKIPPED" || r.status === "FAILED") {
        return void notify.error(r?.error ?? "That message didn't go out.");
      }
      notify.success("Message sent");
      setBody("");
      setSubject("");
      await load();
      router.refresh();
    });

  if (thread === null)
    return (
      <section aria-label="Reach out" className="border-line rounded-3xl border p-4">
        <p className="text-mute text-sm">Loading messages...</p>
      </section>
    );
  if (thread === "error")
    return (
      <section aria-label="Reach out" className="border-line rounded-3xl border p-4">
        <p className="text-mute text-sm">
          Messages couldn&apos;t load.{" "}
          <button type="button" className="underline" onClick={() => void load()}>
            Try again
          </button>
        </p>
      </section>
    );

  const none = !thread.channels.sms && !thread.channels.email;
  const needsSubject = channel === "email" || channel === "whatsapp";
  return (
    <section
      aria-labelledby={`${id}-h`}
      className="border-line flex flex-col gap-3 rounded-3xl border p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${id}-h`} className="text-[15px] font-semibold">
          Reach out
        </h3>
        {thread.phone && (
          <>
            <button
              type="button"
              onClick={() => setCalling(true)}
              className="bg-soft hover:bg-ink hover:text-shell flex min-h-11 items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold"
            >
              <Phone className="size-4" aria-hidden /> Call
            </button>
            <CallDialog
              open={calling}
              onOpenChange={(o) => {
                setCalling(o);
                if (!o) void load();
              }}
              person={{
                target: { type: "lead", id: leadId },
                name: thread.name,
                about: null,
                phone: thread.phone,
              }}
            />
          </>
        )}
      </div>

      {none ? (
        <p className="text-mute text-sm">
          No phone number or email on this lead yet. Add one below to message them.
        </p>
      ) : (
        <>
          <div role="radiogroup" aria-label="Send by" className="flex flex-wrap gap-1.5">
            {CHANNELS.map(({ key, label, icon: Icon }) => {
              const on = thread.channels[key];
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={channel === key}
                  disabled={!on}
                  title={on ? undefined : key === "email" ? "No email address" : "No phone number"}
                  onClick={() => setChannel(key)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold disabled:opacity-40",
                    channel === key ? "bg-ink text-shell" : "bg-soft",
                  )}
                >
                  <Icon className="size-4" aria-hidden /> {label}
                </button>
              );
            })}
          </div>
          {needsSubject && (
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              {channel === "email" ? "Subject" : "Title"}
              <input
                className={cn(field, "rounded-full")}
                value={subject}
                maxLength={150}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
          )}
          <label htmlFor={`${id}-body`} className="text-[13px] font-semibold">
            Message
          </label>
          <textarea
            id={`${id}-body`}
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a message, or let Brutus draft one."
            className={cn(field, "rounded-[22px]")}
          />
          <div className="flex flex-wrap gap-2">
            <AppButton
              type="button"
              size="sm"
              variant="secondary"
              icon={Sparkles}
              loading={drafting}
              disabled={drafting || sending}
              onClick={() => void draft(body.trim() !== "")}
            >
              {drafting ? "Brutus is drafting" : body.trim() ? "Draft again" : "Draft with Brutus"}
            </AppButton>
            <AppButton
              type="button"
              size="sm"
              icon={Send}
              loading={sending}
              disabled={sending || drafting || !body.trim() || (needsSubject && !subject.trim())}
              onClick={send}
            >
              Send
            </AppButton>
          </div>
          <p className="text-mute text-xs">
            People on your do-not-contact list are never messaged. A new lead moves to Contacted
            once a message goes out.
          </p>
        </>
      )}

      {thread.messages.length > 0 && (
        <ol aria-label="Messages" className="flex flex-col gap-2 pt-1">
          {thread.messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                "max-w-[90%] rounded-2xl px-3 py-2 text-sm whitespace-pre-line",
                m.direction === "OUT"
                  ? "bg-soft self-end"
                  : "bg-card border-line self-start border",
              )}
            >
              {m.body}
              <span className="text-mute mt-1 block text-[11px]">
                {m.direction === "OUT" ? "Sent" : "Received"} by {m.channel.toLowerCase()} ·{" "}
                {fmt.dateTime(m.sentAt)}
                {m.status === "FAILED" ? " · Failed" : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
