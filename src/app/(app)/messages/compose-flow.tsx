"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeft, Check, Search, Send, UserPlus, Users } from "lucide-react";
import { LeadStatus, Tier } from "@prisma/client";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { LoaderPill } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { TIER_LABEL } from "@/modules/accounts/types";
import { listAudienceAction, sendBulkAction } from "@/modules/messages/actions";
import {
  AUDIENCE_LABEL,
  AUDIENCES,
  BULK_MAX,
  CHANNEL_LABEL,
  EMAIL_BODY_MAX,
  EMAIL_SUBJECT_MAX,
  MESSAGE_CHANNELS,
  SMS_MAX,
  WHATSAPP_MAX,
  WHATSAPP_TITLE_MAX,
  type Audience,
  type AudienceMember,
  type BulkOutcome,
  type MessageChannel,
} from "@/modules/messages/types";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";

import { CHANNEL_ICON } from "./thread-view";

const field =
  "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";

const BODY_MAX: Record<MessageChannel, number> = {
  sms: SMS_MAX,
  email: EMAIL_BODY_MAX,
  whatsapp: WHATSAPP_MAX,
};

type Step = "message" | "audience" | "recipients" | "done";
const STEPS: { key: Exclude<Step, "done">; label: string }[] = [
  { key: "message", label: "Message" },
  { key: "audience", label: "Audience" },
  { key: "recipients", label: "Recipients" },
];

/**
 * New message, compose first: write it on a channel, choose the audience (contacts or leads, with
 * a filter), pick who gets it, send. One recipient or many: each is stored like a single send.
 */
export function ComposeFlow({
  open,
  canAddContact,
  onClose,
  onAddContact,
  onOpenConversation,
  onSent,
}: {
  open: boolean;
  canAddContact: boolean;
  onClose: () => void;
  onAddContact: () => void;
  onOpenConversation: (contactId: string) => void;
  onSent: () => void;
}) {
  const [step, setStep] = useState<Step>("message");
  const [channel, setChannel] = useState<MessageChannel>("sms");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<Audience>("contacts");
  const [tier, setTier] = useState<Tier | null>(null);
  const [leadStatus, setLeadStatus] = useState<LeadStatus | null>(null);
  const [q, setQ] = useState("");
  const [members, setMembers] = useState<AudienceMember[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null);
  const [sending, start] = useTransition();
  const seq = useRef(0);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // A fresh start each time it opens.
  useEffect(() => {
    if (!open) return;
    setStep("message");
    setSubject("");
    setBody("");
    setPicked(new Set());
    setOutcome(null);
    setError(null);
    setQ("");
  }, [open]);

  const needsSubject = channel !== "sms";
  const subjectLabel = channel === "email" ? "Subject" : "Title";
  const subjectMax = channel === "email" ? EMAIL_SUBJECT_MAX : WHATSAPP_TITLE_MAX;

  // The audience list, whenever the recipients step is shown or its filters change.
  useEffect(() => {
    if (!open || step !== "recipients") return;
    const n = ++seq.current;
    setMembers(null);
    const t = setTimeout(
      async () => {
        const r = await listAudienceAction({ audience, channel, q, tier, leadStatus });
        if (n !== seq.current) return;
        if (r.ok) setMembers(r.data);
        else {
          setMembers([]);
          notify.error(r.error.message);
        }
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [open, step, audience, channel, q, tier, leadStatus]);

  const reachable = useMemo(() => (members ?? []).filter((m) => !m.blocked), [members]);
  const allPicked = reachable.length > 0 && reachable.every((m) => picked.has(m.id));

  const toMessageNext = () => {
    if (needsSubject && !subject.trim()) return setError(`Add a ${subjectLabel.toLowerCase()}.`);
    if (!body.trim()) return setError("Write a message first.");
    if (body.length > BODY_MAX[channel])
      return setError(`Keep it under ${BODY_MAX[channel].toLocaleString("en-GB")} characters.`);
    setError(null);
    setStep("audience");
  };

  const send = () => {
    if (picked.size === 0) return setError("Pick at least one person.");
    setError(null);
    const ids = [...picked];
    start(async () => {
      const base = { channel, audience, ids, body };
      const input =
        channel === "email"
          ? { ...base, subject }
          : channel === "whatsapp"
            ? { ...base, title: subject }
            : base;
      const r = await sendBulkAction(input);
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      onSent();
      // One contact: go straight to the conversation, as a single send always did.
      if (audience === "contacts" && ids.length === 1 && r.data.skipped === 0) {
        notify.success(`${CHANNEL_LABEL[channel]} sent`);
        onOpenConversation(ids[0]!);
        return;
      }
      setOutcome(r.data);
      setStep("done");
    });
  };

  const names = new Map((members ?? []).map((m) => [m.id, m.name]));

  return (
    <DockedDrawer
      record={false}
      open={open}
      onClose={onClose}
      title="New message"
      subtitle={step === "done" ? "Sent" : "Write it, choose the audience, pick who gets it"}
    >
      {step !== "done" && (
        <ol aria-label="Steps" className="flex items-center gap-1.5 text-xs font-semibold">
          {STEPS.map((s, i) => {
            const at = STEPS.findIndex((x) => x.key === step);
            const state = i < at ? "done" : i === at ? "current" : "next";
            return (
              <li
                key={s.key}
                aria-current={state === "current" ? "step" : undefined}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-2.5 py-1",
                  state === "current" && "bg-ink text-shell",
                  state === "done" && "bg-soft",
                  state === "next" && "text-mute",
                )}
              >
                {state === "done" ? (
                  <Check aria-hidden className="size-3.5" />
                ) : (
                  <span>{i + 1}</span>
                )}
                {s.label}
              </li>
            );
          })}
        </ol>
      )}

      {step === "message" && (
        <form
          className="flex flex-col gap-3"
          aria-label="Write the message"
          onSubmit={(e) => {
            e.preventDefault();
            toMessageNext();
          }}
        >
          <div role="radiogroup" aria-label="Channel" className="flex flex-wrap gap-1.5">
            {MESSAGE_CHANNELS.map((c) => {
              const Icon = CHANNEL_ICON[c];
              const on = c === channel;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setChannel(c);
                    setError(null);
                  }}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors",
                    on ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
                  )}
                >
                  <Icon aria-hidden className="size-4" />
                  {CHANNEL_LABEL[c]}
                </button>
              );
            })}
          </div>
          {needsSubject && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold">{subjectLabel}</span>
              <input
                value={subject}
                maxLength={subjectMax}
                onChange={(e) => setSubject(e.target.value)}
                className={field}
              />
            </label>
          )}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="compose-body" className="text-[13px] font-semibold">
              Message
            </label>
            <textarea
              id="compose-body"
              aria-describedby="compose-count"
              ref={bodyRef}
              value={body}
              rows={channel === "email" ? 8 : 5}
              onChange={(e) => setBody(e.target.value)}
              className={cn(field, "resize-y")}
            />
            <span
              id="compose-count"
              className={cn(
                "text-mute self-end text-xs tabular-nums",
                body.length > BODY_MAX[channel] && "text-danger",
              )}
            >
              {body.length.toLocaleString("en-GB")} / {BODY_MAX[channel].toLocaleString("en-GB")}
            </span>
          </div>
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <AppButton type="submit">Next: audience</AppButton>
          </div>
        </form>
      )}

      {step === "audience" && (
        <div className="flex flex-col gap-3">
          <div role="radiogroup" aria-label="Audience" className="grid grid-cols-2 gap-2">
            {AUDIENCES.map((a) => {
              const on = a === audience;
              return (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setAudience(a);
                    setPicked(new Set());
                  }}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-2xl border-[1.5px] p-3.5 text-left transition-colors",
                    on ? "border-ink bg-soft" : "border-line hover:bg-soft",
                  )}
                >
                  <span className="text-sm font-semibold">{AUDIENCE_LABEL[a]}</span>
                  <span className="text-mute text-xs">
                    {a === "contacts"
                      ? "People on your accounts. Their messages show here, by conversation."
                      : "Worked leads not converted yet. Messages go on each lead."}
                  </span>
                </button>
              );
            })}
          </div>
          {audience === "contacts" ? (
            <FilterChips
              label="Account tier"
              value={tier}
              options={Object.values(Tier).map((t) => ({ value: t, label: TIER_LABEL[t] }))}
              onChange={setTier}
            />
          ) : (
            <FilterChips
              label="Lead status"
              value={leadStatus}
              options={Object.values(LeadStatus).map((s) => ({
                value: s,
                label: LEAD_STATUS_LABEL[s],
              }))}
              onChange={setLeadStatus}
            />
          )}
          <div className="flex justify-between gap-2">
            <AppButton variant="secondary" icon={ArrowLeft} onClick={() => setStep("message")}>
              Back
            </AppButton>
            <AppButton icon={Users} onClick={() => setStep("recipients")}>
              Next: recipients
            </AppButton>
          </div>
        </div>
      )}

      {step === "recipients" && (
        <div className="flex min-h-0 flex-col gap-3">
          <label className="bg-soft flex h-11 shrink-0 items-center gap-2 rounded-full px-4">
            <Search aria-hidden className="text-mute size-4 shrink-0" />
            <span className="sr-only">Search {AUDIENCE_LABEL[audience].toLowerCase()}</span>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={
                audience === "contacts" ? "Search a name or account" : "Search a name or company"
              }
              className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>

          {members === null ? (
            <LoaderPill label={`Loading ${AUDIENCE_LABEL[audience].toLowerCase()}`} />
          ) : members.length === 0 ? (
            <p className="text-mute py-4 text-center text-sm">
              {q
                ? `No ${AUDIENCE_LABEL[audience].toLowerCase()} match "${q}".`
                : `No ${AUDIENCE_LABEL[audience].toLowerCase()} in this audience.`}
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 px-1 text-xs">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={allPicked}
                    disabled={reachable.length === 0}
                    onChange={() =>
                      setPicked(allPicked ? new Set() : new Set(reachable.map((m) => m.id)))
                    }
                    className="accent-ink size-4"
                  />
                  Select all who can get {CHANNEL_LABEL[channel]} ({reachable.length})
                </label>
                {members.length >= BULK_MAX && (
                  <span className="text-mute">First {BULK_MAX}. Search to narrow.</span>
                )}
              </div>
              <ul aria-label="Recipients" className="flex flex-col gap-0.5">
                {members.map((m) => (
                  <li key={m.id}>
                    <label
                      className={cn(
                        "flex items-center gap-3 rounded-2xl p-2.5",
                        m.blocked ? "opacity-50" : "hover:bg-soft cursor-pointer",
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={!!m.blocked}
                        checked={picked.has(m.id)}
                        onChange={() =>
                          setPicked((p) => {
                            const next = new Set(p);
                            if (next.has(m.id)) next.delete(m.id);
                            else next.add(m.id);
                            return next;
                          })
                        }
                        className="accent-ink size-4 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{m.name}</span>
                        <span className="text-mute block truncate text-xs">
                          {m.blocked ? m.blocked : `${m.detail} · ${m.address}`}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          {canAddContact && audience === "contacts" && (
            <button
              type="button"
              onClick={onAddContact}
              className="text-mute hover:text-ink inline-flex items-center gap-1.5 self-start text-xs font-semibold underline-offset-2 hover:underline"
            >
              <UserPlus aria-hidden className="size-3.5" />
              Not on file? Add a contact
            </button>
          )}

          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
          <div className="bg-card border-line sticky -bottom-5 z-10 -mx-6 -mb-5 flex justify-between gap-2 border-t px-6 py-4">
            <AppButton variant="secondary" icon={ArrowLeft} onClick={() => setStep("audience")}>
              Back
            </AppButton>
            <AppButton icon={Send} loading={sending} onClick={send} disabled={picked.size === 0}>
              {picked.size === 0
                ? "Pick who gets it"
                : `Send ${CHANNEL_LABEL[channel]} to ${picked.size} ${picked.size === 1 ? "person" : "people"}`}
            </AppButton>
          </div>
        </div>
      )}

      {step === "done" && outcome && (
        <div className="flex flex-col gap-3">
          <p className="text-sm" role="status">
            <strong>{outcome.sent}</strong> sent
            {outcome.failed > 0 && (
              <>
                , <strong>{outcome.failed}</strong> failed
              </>
            )}
            {outcome.skipped > 0 && (
              <>
                , <strong>{outcome.skipped}</strong> skipped
              </>
            )}
            .
          </p>
          {outcome.results.some((r) => r.status === "FAILED" || r.status === "SKIPPED") && (
            <ul aria-label="Not sent" className="flex flex-col gap-1 text-sm">
              {outcome.results
                .filter((r) => r.status === "FAILED" || r.status === "SKIPPED")
                .map((r) => (
                  <li key={r.id} className="bg-soft rounded-2xl px-3.5 py-2">
                    <span className="font-semibold">{r.name || names.get(r.id) || "Someone"}</span>
                    <span className="text-mute block text-xs">
                      {r.status === "FAILED" ? "Failed" : "Skipped"}: {r.error}
                    </span>
                  </li>
                ))}
            </ul>
          )}
          <p className="text-mute text-xs">
            {audience === "contacts"
              ? "Each message is in its conversation here and on the account timeline. A failed one can be retried from the conversation."
              : "Each message is on the lead's conversation in Leads."}
          </p>
          <div className="flex justify-end">
            <AppButton onClick={onClose}>Done</AppButton>
          </div>
        </div>
      )}
    </DockedDrawer>
  );
}

function FilterChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (v: T | null) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] font-semibold" id={`chips-${label}`}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={`chips-${label}`} className="flex flex-wrap gap-1.5">
        {[{ value: null, label: "All" } as { value: T | null; label: string }, ...options].map(
          (o) => (
            <button
              key={o.value ?? "all"}
              type="button"
              role="radio"
              aria-checked={value === o.value}
              onClick={() => onChange(o.value)}
              className={cn(
                "h-8 rounded-full border px-3 text-xs font-semibold transition-colors",
                value === o.value ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
              )}
            >
              {o.label}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
