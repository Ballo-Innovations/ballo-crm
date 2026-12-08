"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Mail, MessageSquare, RefreshCw, Send, Sparkles } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import { draftMessageAction, launchCampaignAction } from "@/modules/campaigns/actions";
import { formFollowUpAction } from "@/modules/publicpages/actions";
import {
  followUpChannel,
  followUpGoal,
  followUpName,
  reachableIds,
  type FollowUpChannel,
} from "@/modules/publicpages/follow-up";
import type { FormFollowUp } from "@/modules/publicpages/queries";

const field =
  "bg-card focus:border-ink w-full rounded-2xl border-[1.5px] border-transparent px-4 py-2.5 text-sm outline-none";

/**
 * Brutus's follow-up for a form: the people it brought in who have not heard from us, the channel
 * that reaches most of them, and a message drafted for what the form was for. Editable, then sent
 * as a campaign to those leads (do-not-contact and consent rules apply at send).
 */
export function FollowUp({ pageId, open }: { pageId: string; open: boolean }) {
  const [data, setData] = useState<FormFollowUp | "error" | null>(null);
  const [channel, setChannel] = useState<FollowUpChannel>("email");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [ai, setAi] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [sending, startSend] = useTransition();
  const loaded = useRef(false);

  const draft = useCallback(async (f: FormFollowUp, ch: FollowUpChannel, regenerate = false) => {
    setDrafting(true);
    const res = await draftMessageAction({
      channel: ch,
      goal: followUpGoal(f.title, f.intro, f.fields),
      // Only placeholders every one of these people can fill: no gap like "help  with?".
      fields: f.fields,
      tone: "friendly",
      language: "en",
      regenerate,
    });
    setDrafting(false);
    if (!res.ok) return void notify.error(res.error.message);
    setSubject(res.data.subject);
    setBody(res.data.body);
    setAi(res.data.ai);
  }, []);

  const load = useCallback(async () => {
    const res = await formFollowUpAction(pageId);
    if (!res.ok) return setData("error");
    setData(res.data);
    const ch = followUpChannel(res.data.leads);
    if (ch) {
      setChannel(ch);
      await draft(res.data, ch);
    }
  }, [pageId, draft]);

  useEffect(() => {
    if (!open || loaded.current) return;
    loaded.current = true;
    void load();
  }, [open, load]);

  if (data === null)
    return (
      <section aria-label="Follow-up" className="border-line rounded-3xl border p-5">
        <p className="text-mute flex items-center gap-2 text-sm">
          <Sparkles className="size-4" /> Brutus is looking at who this form brought in...
        </p>
      </section>
    );
  if (data === "error")
    return (
      <section aria-label="Follow-up" className="border-line rounded-3xl border p-5 text-sm">
        <p>The follow-up didn&apos;t load.</p>
        <AppButton
          variant="secondary"
          size="sm"
          className="mt-2"
          onClick={() => {
            setData(null);
            void load();
          }}
        >
          Try again
        </AppButton>
      </section>
    );

  const email = reachableIds(data.leads, "email");
  const sms = reachableIds(data.leads, "sms");
  const ids = channel === "email" ? email : sms;
  const lastLine = data.last
    ? `Last follow-up went to ${data.last.people} ${data.last.people === 1 ? "person" : "people"}.`
    : null;

  if (!data.leads.length)
    return (
      <section aria-label="Follow-up" className="border-line rounded-3xl border p-5">
        <h3 className="flex items-center gap-2 font-semibold">
          <Sparkles className="size-4" /> Follow-up
        </h3>
        <p className="text-mute mt-1 text-sm">
          Nobody new from this form yet. When answers come in, Brutus suggests a message to send
          them. {lastLine}
        </p>
      </section>
    );

  const switchTo = (ch: FollowUpChannel) => {
    if (ch === channel) return;
    setChannel(ch);
    void draft(data, ch);
  };

  const send = () =>
    startSend(async () => {
      const res = await launchCampaignAction({
        name: followUpName(data.title),
        audience: "leads",
        channel,
        ids,
        subject: channel === "sms" ? "" : subject,
        body,
      });
      if (!res.ok) return void notify.error(res.error.message);
      const o = res.data;
      if (o.status === "PENDING_APPROVAL")
        notify.info("Sent for approval. It goes out once a manager approves it.");
      else if (o.status === "SCHEDULED") notify.success("Scheduled.");
      else
        notify.success(
          `Sent to ${o.sent} ${o.sent === 1 ? "person" : "people"}` +
            (o.skipped + o.failed ? `, ${o.skipped + o.failed} not sent` : ""),
        );
      loaded.current = true;
      setData(null);
      await load();
    });

  const chip = (ch: FollowUpChannel, Icon: typeof Mail, label: string, n: number) => (
    <button
      type="button"
      onClick={() => switchTo(ch)}
      disabled={!n || drafting}
      aria-pressed={channel === ch}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold disabled:opacity-40",
        // The panel is dark: the picked channel is light, the other a faint chip, both readable.
        channel === ch ? "bg-shell text-ink" : "text-shell bg-white/10 hover:bg-white/20",
      )}
    >
      <Icon className="size-4" /> {label} ({n})
    </button>
  );

  return (
    <section
      aria-labelledby={`fu-${pageId}`}
      className="bg-ink text-shell flex flex-col gap-3 rounded-3xl p-5"
    >
      <div>
        <h3 id={`fu-${pageId}`} className="flex items-center gap-2 font-semibold">
          <Sparkles className="text-signal size-4" /> Brutus suggests a follow-up
        </h3>
        <p className="mt-1 text-sm opacity-80">
          {data.leads.length} {data.leads.length === 1 ? "person" : "people"} from this form{" "}
          {data.leads.length === 1 ? "hasn't" : "haven't"} heard from you yet. {lastLine}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {chip("email", Mail, "Email", email.length)}
        {chip("sms", MessageSquare, "SMS", sms.length)}
      </div>
      <div className="text-ink flex flex-col gap-2">
        {channel === "email" && (
          <input
            className={field}
            aria-label="Subject"
            placeholder="Subject"
            value={subject}
            disabled={drafting}
            onChange={(e) => setSubject(e.target.value)}
          />
        )}
        <textarea
          className={cn(field, "min-h-[150px] resize-y")}
          aria-label="Message"
          value={drafting ? "Brutus is writing..." : body}
          disabled={drafting}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      <p className="text-sm opacity-80">
        Goes to {ids.length} {ids.length === 1 ? "person" : "people"} by{" "}
        {channel === "email" ? "email" : "SMS"}
        {ai ? ", drafted by Brutus" : ""}. People on your do-not-contact list are skipped.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <AppButton
          variant="ghost"
          size="sm"
          icon={RefreshCw}
          className="text-shell hover:bg-white/10"
          disabled={drafting || sending}
          onClick={() => void draft(data, channel, true)}
        >
          Write it again
        </AppButton>
        <AppButton
          variant="hero"
          icon={Send}
          loading={sending}
          disabled={
            drafting ||
            sending ||
            !ids.length ||
            !body.trim() ||
            (channel === "email" && !subject.trim())
          }
          onClick={send}
        >
          Send to {ids.length}
        </AppButton>
      </div>
    </section>
  );
}
