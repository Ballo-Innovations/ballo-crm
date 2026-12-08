"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, FileText, Sparkles } from "lucide-react";

import { useVocabulary } from "@/components/industry/industry-provider";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { draftBriefMessageAction, getMemberBriefAction } from "@/modules/abm/actions";
import type { BriefDraft, MemberBriefView } from "@/modules/abm/types";
import { STANCE_LABEL } from "@/modules/accounts/types";
import { sendMaterialAction } from "@/modules/materials/actions";
import { KIND_LABEL } from "@/modules/materials/service";
import { sendMessageAction } from "@/modules/messages/actions";

type Load =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: MemberBriefView };

const SMS_MAX = 480;

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h5 className="text-mute text-xs font-semibold">{title}</h5>
      {children}
    </section>
  );
}

/**
 * How to talk to one member of the buying committee: what their role cares about, what to say,
 * what to ask, the usual objection, the next step, proof material for the role, and a message
 * written to them (Brutus, or the template) that can be sent from here.
 */
export function MemberBrief({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const labels = useVocabulary().labels.committeeRole;
  const [state, setState] = useState<Load>({ status: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    setState({ status: "loading" });
    const res = await getMemberBriefAction(memberId).catch(() => null);
    if (turn !== latest.current) return;
    setState(res?.ok ? { status: "ready", data: res.data } : { status: "error" });
  }, [memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  const b = state.status === "ready" ? state.data : null;
  return (
    <section
      aria-label={b ? `Brief for ${b.name}` : "Committee member brief"}
      data-testid="member-brief"
      className="bg-soft flex flex-col gap-3 rounded-[22px] p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            {b ? `How to talk to ${b.firstName}` : "Committee member brief"}
          </p>
          {b && (
            <p className="text-mute text-xs">
              {[labels[b.role], STANCE_LABEL[b.stance], b.engaged ? "Engaged" : "Not engaged yet"]
                .filter(Boolean)
                .join(" - ")}
            </p>
          )}
        </div>
        <AppButton size="sm" variant="ghost" onClick={onClose}>
          Close
        </AppButton>
      </div>

      {state.status === "loading" && <GhostRows count={3} />}
      {state.status === "error" && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span>The brief didn&apos;t load.</span>
          <AppButton size="sm" variant="ghost" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {b && (
        <>
          <Block title="What they care about">
            <p className="text-sm">{b.focus}</p>
          </Block>
          <Block title="What to say">
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
              {b.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Block>
          <Block title="Ask them">
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
              {b.questions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </Block>
          <Block title="If they say">
            <p className="text-sm">
              &ldquo;{b.objection.says}&rdquo; {b.objection.answer}
            </p>
          </Block>
          <Block title="Next step">
            <p className="text-sm font-medium" data-testid="brief-next-step">
              {b.nextStep}
            </p>
          </Block>
          <MessageComposer brief={b} />
        </>
      )}
    </section>
  );
}

function MessageComposer({ brief: b }: { brief: MemberBriefView }) {
  const router = useRouter();
  const [materialId, setMaterialId] = useState<string | null>(b.materials[0]?.id ?? null);
  const [draft, setDraft] = useState<BriefDraft | null>(null);
  const [text, setText] = useState("");
  const [channel, setChannel] = useState<"EMAIL" | "SMS">(b.email || !b.phone ? "EMAIL" : "SMS");
  const [subject, setSubject] = useState(b.dealName);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [drafting, startDraft] = useTransition();
  const [sending, startSend] = useTransition();
  const material = b.materials.find((m) => m.id === materialId) ?? null;
  const address = channel === "EMAIL" ? b.email : b.phone;

  function write(regenerate: boolean) {
    startDraft(async () => {
      const res = await draftBriefMessageAction(b.memberId, { materialId, regenerate });
      if (!res.ok) return void notify.error(res.error.message);
      setDraft(res.data);
      setText(res.data.text);
      setErrors({});
    });
  }

  function send() {
    if (!text.trim()) return setErrors({ message: "Write the message." });
    if (channel === "SMS" && text.length > SMS_MAX) {
      return setErrors({ message: `An SMS holds ${SMS_MAX} characters at most.` });
    }
    if (channel === "EMAIL" && !subject.trim()) return setErrors({ subject: "Add a subject." });
    startSend(async () => {
      const res = material
        ? await sendMaterialAction(material.id, b.opportunityId, {
            channel,
            contactId: b.contactId,
            subject,
            message: text.includes("{link}") ? text : `${text}\n\n{link}`,
          })
        : channel === "EMAIL"
          ? await sendMessageAction({
              channel: "email",
              contactId: b.contactId,
              subject,
              body: text,
            })
          : await sendMessageAction({ channel: "sms", contactId: b.contactId, body: text });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success(`Sent to ${b.firstName} ${channel === "EMAIL" ? "by email" : "by SMS"}`);
      setDraft(null);
      setText("");
      router.refresh();
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      notify.success("Message copied");
    } catch {
      notify.error("Couldn't copy. Select the text and copy it.");
    }
  }

  return (
    <div className="border-line flex flex-col gap-3 border-t pt-3">
      <Block title="Proof for this role">
        {b.materials.length === 0 ? (
          <p className="text-mute text-sm">
            No proof material fits this deal yet. Add some in the library and tag who it is for.
          </p>
        ) : (
          <div role="radiogroup" aria-label="Material to include" className="flex flex-col gap-1">
            {[...b.materials, null].map((m) => {
              const id = m?.id ?? null;
              const on = materialId === id;
              return (
                <label
                  key={id ?? "none"}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-2xl border-[1.5px] px-3 py-1.5 text-sm",
                    on ? "border-ink bg-card" : "hover:border-line border-transparent",
                  )}
                >
                  <input
                    type="radio"
                    name={`brief-material-${b.memberId}`}
                    className="accent-ink size-4"
                    checked={on}
                    onChange={() => {
                      setMaterialId(id);
                      setDraft(null);
                    }}
                  />
                  {m ? (
                    <>
                      <FileText className="text-mute size-4 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{m.title}</span>
                        <span className="text-mute block text-xs">
                          {KIND_LABEL[m.kind]}
                          {m.forRole ? " · written for this role" : ""}
                        </span>
                      </span>
                    </>
                  ) : (
                    <span>No material</span>
                  )}
                </label>
              );
            })}
          </div>
        )}
      </Block>

      {!draft ? (
        <div>
          <AppButton size="sm" variant="tertiary" loading={drafting} onClick={() => write(false)}>
            <Sparkles className="size-4" aria-hidden />
            Write a message for {b.firstName}
          </AppButton>
        </div>
      ) : (
        <form
          aria-label={`Message to ${b.firstName}`}
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <p className="text-mute text-xs" data-testid="brief-draft-source">
            {draft.source === "ai"
              ? "Written by Brutus from the brief. Check it before sending."
              : "Written from the brief. Edit it to make it yours."}
          </p>
          {b.canSend && (
            <div role="radiogroup" aria-label="How to send it" className="flex flex-wrap gap-1.5">
              {(
                [
                  ["EMAIL", "Email"],
                  ["SMS", "SMS"],
                ] as const
              ).map(([value, label]) => (
                <label
                  key={value}
                  className={cn(
                    "cursor-pointer rounded-full border-[1.5px] px-3 py-1 text-[13px]",
                    channel === value
                      ? "bg-ink text-shell border-ink"
                      : "border-line hover:border-ink",
                  )}
                >
                  <input
                    type="radio"
                    name={`brief-channel-${b.memberId}`}
                    className="sr-only"
                    checked={channel === value}
                    onChange={() => {
                      setChannel(value);
                      setErrors({});
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}
          {b.canSend && (
            <p className={cn("text-xs", address ? "text-mute" : "text-danger")}>
              {address
                ? `To ${b.name} (${address})`
                : `${b.firstName} has no ${channel === "EMAIL" ? "email address" : "phone number"}.`}
            </p>
          )}
          {b.canSend && channel === "EMAIL" && (
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              Subject
              <input
                value={subject}
                maxLength={200}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setErrors({});
                }}
                aria-invalid={!!errors.subject}
                className={cn(
                  "bg-card h-9 rounded-full border px-3 font-normal outline-none",
                  errors.subject ? "border-danger" : "border-line focus:border-ink",
                )}
              />
              {errors.subject && (
                <span className="text-danger text-xs font-normal">{errors.subject}</span>
              )}
            </label>
          )}
          <label className="flex flex-col gap-1 text-[13px] font-semibold">
            Message
            <textarea
              rows={7}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setErrors({});
              }}
              aria-invalid={!!errors.message}
              className={cn(
                "bg-card w-full resize-y rounded-2xl border px-3 py-2 text-sm font-normal outline-none",
                errors.message ? "border-danger" : "border-line focus:border-ink",
              )}
            />
            <span
              className={cn("text-xs font-normal", errors.message ? "text-danger" : "text-mute")}
            >
              {errors.message ??
                errors.contactId ??
                (material
                  ? `A link to "${material.title}" is added at the end, or where you write {link}.`
                  : channel === "SMS"
                    ? `${text.length} of ${SMS_MAX} characters`
                    : "")}
            </span>
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <AppButton
              type="button"
              size="sm"
              variant="ghost"
              loading={drafting}
              onClick={() => write(true)}
            >
              Write again
            </AppButton>
            <AppButton type="button" size="sm" variant="secondary" onClick={() => void copy()}>
              <Copy className="size-4" aria-hidden />
              Copy
            </AppButton>
            {b.canSend && (
              <AppButton type="submit" size="sm" loading={sending} disabled={!address}>
                Send
              </AppButton>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
