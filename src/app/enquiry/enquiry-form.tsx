"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Dialog } from "radix-ui";
import {
  CircleAlert,
  Clock,
  Info,
  Lock,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Send,
  X,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { CompassMark } from "@/components/shared/compass-mark";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { cn } from "@/lib/utils";
import { fieldErrors } from "@/lib/validation";
import { formatPhone } from "@/modules/accounts/phone";
import {
  cancelCallbackAction,
  changeCallbackAction,
  restoreCallbackAction,
  saveCallbackNoteAction,
} from "@/modules/enquiry/actions";
import { callChangeSchema, enquirySchema } from "@/modules/enquiry/schema";
import {
  AFTERNOON_GONE,
  SCHOOL_GRADES,
  callHeading,
  callHint,
  callSlot,
  callTimeOptions,
  consentText,
  hoursText,
  nationalPhone,
  replyBy,
  replyHeading,
  replyHint,
  replyWithin,
  slotFromView,
  whatsappLink,
} from "@/modules/enquiry/service";
import {
  CALLBACK_NOTE_MAX,
  type CallTime,
  type EnquiryReceipt,
  type EnquiryView,
  type ReplyPath,
} from "@/modules/enquiry/types";
import { submitEnquiryAction } from "@/modules/pipeline/intake/actions";

import { AreaField, Chips, Field, Segmented, SelectField } from "./fields";

// The public enquiry page, page review option C "WhatsApp or a call back": WhatsApp first, then
// "Call me back" (a number, a name and a time) or "Email us". After a call request the visitor
// can add a note for the caller, change the number or cancel the call (with Undo), keyed by the
// token the server signed (src/modules/enquiry). The server sends its clock so the first render
// matches; the browser's clock takes over once the page is live.

type Values = {
  phone: string;
  contactName: string;
  when: CallTime;
  email: string;
  company: string;
  grade: string;
  message: string;
};

const EMPTY: Values = {
  phone: "",
  contactName: "",
  when: "ASAP",
  email: "",
  company: "",
  grade: "",
  message: "",
};

type CallReceipt = Extract<EnquiryReceipt, { path: "call" }>;
type Sent = { receipt: EnquiryReceipt; cancelled: boolean; note: string };
type Failure = { message: string | null };
type FocusTarget = "heading" | "bad" | "phone" | "name" | "note" | "noteButton";

const PATHS = [
  { value: "call", label: "Call me back", icon: Phone },
  { value: "email", label: "Email us", icon: Mail },
] as const;

const GRADE_GROUPS = SCHOOL_GRADES.map((s) => ({ label: s.section, options: s.grades }));
const TRY_AGAIN = "That did not go through. Try again in a moment.";

/** The clock: the server's on the first render, so it matches, then the browser's. */
function useNow(serverNow: string): Date {
  const [now, setNow] = useState(() => new Date(serverNow));
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = window.setTimeout(tick, 0);
    const every = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);
  return now;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function EnquiryForm({ view, slug }: { view: EnquiryView; slug?: string }) {
  const now = useNow(view.now);
  const words = view.words;
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();

  const [path, setPath] = useState<ReplyPath>("call");
  const [values, setValues] = useState<Values>(EMPTY);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  const [sent, setSent] = useState<Sent | null>(null);
  const [changing, setChanging] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState<"note" | "cancel" | "restore" | null>(null);

  const [focusRequest, setFocusRequest] = useState<{ target: FocusTarget; n: number } | null>(
    null,
  );
  const focus = (target: FocusTarget) => setFocusRequest((r) => ({ target, n: (r?.n ?? 0) + 1 }));
  useEffect(() => {
    if (!focusRequest) return;
    const root = form.current;
    const el: HTMLElement | null | undefined =
      focusRequest.target === "heading"
        ? heading.current
        : focusRequest.target === "bad"
          ? root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-bad] input')
          : document.getElementById(`enquiry-${focusRequest.target}`);
    el?.focus();
  }, [focusRequest]);

  const zone = view.timeZone;
  const options = callTimeOptions(now, view.hours, zone);
  const whenOffered = options.some((o) => o.value === values.when);
  const slot = callSlot(values.when, now, view.responseMinutes, view.hours, zone);
  const chat = whatsappLink(view.whatsapp, `Hello ${view.name}, ${words.ask}`);
  const shownNumber = view.whatsapp ? formatPhone(view.whatsapp) : "";
  const receipt = sent ? sent.receipt : null;
  const callReceipt: CallReceipt | null = receipt?.path === "call" ? receipt : null;

  /** What the form sends for the way they picked: only the fields they can see. */
  function payload(v: Values, p: ReplyPath): Record<string, string> {
    const out: Record<string, string> = {
      path: p,
      contactName: v.contactName,
      consent: consent ? "on" : "",
    };
    if (p === "call") {
      out.phone = v.phone;
      out.when = v.when;
    } else {
      out.email = v.email;
      out.message = v.message;
      if (words.company) out.company = v.company;
    }
    if (words.grades) out.grade = v.grade;
    return out;
  }

  /** The same checks the server makes, so a field is fixed before anything is sent. */
  function check(v: Values, p: ReplyPath): Record<string, string> {
    const parsed = changing
      ? callChangeSchema.safeParse({ contactName: v.contactName, phone: v.phone, when: v.when })
      : enquirySchema.safeParse(payload(v, p));
    const errs: Record<string, string> = parsed.success ? {} : fieldErrors(parsed.error);
    if (p === "call" && !callSlot(v.when, now, view.responseMinutes, view.hours, zone)) {
      errs.when = AFTERNOON_GONE;
    }
    return errs;
  }

  function update<K extends keyof Values>(key: K, value: Values[K]) {
    const next = { ...values, [key]: value };
    setValues(next);
    if (submitted) setErrors(check(next, path));
  }

  function choosePath(next: ReplyPath) {
    setPath(next);
    setErrors({});
    setSubmitted(false);
    setFailure(null);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const errs = check(values, path);
    setSubmitted(true);
    setErrors(errs);
    if (Object.keys(errs).length) {
      focus("bad");
      return;
    }
    setFailure(null);
    start(async () => {
      try {
        if (changing && callReceipt?.token) {
          const res = await changeCallbackAction(callReceipt.token, {
            contactName: values.contactName,
            phone: values.phone,
            when: values.when,
          });
          if (res.ok) {
            setSent((s) =>
              s && s.receipt.path === "call"
                ? {
                    ...s,
                    receipt: {
                      ...s.receipt,
                      slot: res.slot ?? s.receipt.slot,
                      phone: res.phone ?? s.receipt.phone,
                      name: res.name ?? s.receipt.name,
                    },
                  }
                : s,
            );
            setChanging(false);
            notify.success("Call details changed");
            focus("heading");
          } else if (res.code === "VALIDATION" && res.fields) {
            setErrors(res.fields);
            focus("bad");
          } else {
            setFailure({ message: res.message });
          }
          return;
        }
        // The website script adds its visitor id to links that lead here (E17-06).
        const visitor = new URLSearchParams(window.location.search).get("bvid") ?? undefined;
        const res = await submitEnquiryAction(
          { ...payload(values, path), website: honeypot.current?.value ?? "" },
          slug,
          visitor,
        );
        if (res.ok) {
          setSent({ receipt: res.receipt, cancelled: false, note: "" });
          setSubmitted(false);
          focus("heading");
        } else if (res.code === "VALIDATION" && res.fields) {
          setErrors(res.fields);
          focus("bad");
        } else {
          setFailure({ message: res.code === "INTERNAL" ? null : res.message });
        }
      } catch {
        setFailure({ message: null });
      }
    });
  }

  function startChange() {
    if (!callReceipt) return;
    setValues((v) => ({
      ...v,
      phone: nationalPhone(callReceipt.phone),
      contactName: callReceipt.name,
      when: callReceipt.slot.when,
    }));
    setPath("call");
    setErrors({});
    setSubmitted(false);
    setFailure(null);
    setNoteOpen(false);
    setChanging(true);
    focus("phone");
  }

  function stopChange() {
    setChanging(false);
    setErrors({});
    setFailure(null);
    focus("heading");
  }

  function sendAnother() {
    setSent(null);
    setValues(EMPTY);
    setConsent(false);
    setErrors({});
    setSubmitted(false);
    setPath("email");
    focus("name");
  }

  async function writeNote(text: string): Promise<boolean> {
    const token = callReceipt?.token;
    if (!token) return false;
    try {
      const res = await saveCallbackNoteAction(token, text);
      if (res.ok) {
        setSent((s) => (s ? { ...s, note: text } : s));
        return true;
      }
      if (res.fields?.note) setNoteError(res.fields.note);
      else notify.error(res.message);
    } catch {
      notify.error(TRY_AGAIN);
    }
    return false;
  }

  async function saveNote() {
    const text = noteDraft.replace(/\s+/g, " ").trim();
    if (!text) {
      setNoteError("Write a note, or cancel.");
      focus("note");
      return;
    }
    const before = sent?.note ?? "";
    setBusy("note");
    const ok = await writeNote(text);
    setBusy(null);
    if (!ok) return;
    setNoteOpen(false);
    focus("noteButton");
    notify.undoable(before ? "Note updated" : "Note added for the caller", () => {
      void writeNote(before);
    });
  }

  function openNote() {
    setNoteDraft(sent?.note ?? "");
    setNoteError(undefined);
    setNoteOpen(true);
    focus("note");
  }

  async function restore(fromUndo: boolean) {
    const token = callReceipt?.token;
    if (!token) return;
    setBusy("restore");
    try {
      const res = await restoreCallbackAction(token);
      if (!res.ok) {
        notify.error(res.message);
        return;
      }
      setSent((s) =>
        s && s.receipt.path === "call"
          ? { ...s, cancelled: false, receipt: { ...s.receipt, slot: res.slot ?? s.receipt.slot } }
          : s,
      );
      focus("heading");
      if (!fromUndo) notify.success("Call booked again");
    } catch {
      notify.error(TRY_AGAIN);
    } finally {
      setBusy(null);
    }
  }

  async function cancelCall() {
    const token = callReceipt?.token;
    if (!token) return;
    setBusy("cancel");
    try {
      const res = await cancelCallbackAction(token);
      if (!res.ok) {
        notify.error(res.message);
        return;
      }
      setCancelOpen(false);
      setNoteOpen(false);
      setSent((s) => (s ? { ...s, cancelled: true } : s));
      focus("heading");
      notify.undoable("Call cancelled", () => {
        void restore(true);
      });
    } catch {
      notify.error(TRY_AGAIN);
    } finally {
      setBusy(null);
    }
  }

  // ---------- What the card shows ----------

  const altChat = chat ? (
    <p className="text-mute mt-3 text-center text-[12.5px] leading-normal">
      Rather chat now?{" "}
      <a href={chat} target="_blank" rel="noopener noreferrer" className={LINK}>
        WhatsApp {shownNumber}
      </a>
    </p>
  ) : null;

  function closedBody() {
    return (
      <>
        <h1 ref={heading} tabIndex={-1} className={H1}>
          Not taking requests here right now
        </h1>
        <p className={SUB}>
          Nothing has been sent from this page.{" "}
          {chat
            ? `You can still reach ${view.name} on WhatsApp.`
            : `Please contact ${view.name} directly.`}
        </p>
        {chat && (
          <>
            <WhatsAppHero href={chat} />
            {view.hoursSet && <p className={CAPTION}>{hoursText(view.hours)}</p>}
          </>
        )}
      </>
    );
  }

  function callBody(receipt: CallReceipt, cancelled: boolean, note: string) {
    const phone = formatPhone(receipt.phone);
    if (cancelled) {
      return (
        <>
          <DoneIcon soft>
            <X className="size-[22px]" />
          </DoneIcon>
          <h1 ref={heading} tabIndex={-1} className={H1}>
            Call cancelled
          </h1>
          <p className={SUB}>We will not call {phone}. Changed your mind?</p>
          <AppButton
            size="lg"
            icon={Phone}
            className="w-full"
            loading={busy === "restore"}
            onClick={() => void restore(false)}
          >
            Ask for the call again
          </AppButton>
          {altChat}
        </>
      );
    }
    const token = receipt.token;
    return (
      <>
        <DoneIcon>
          <Phone className="size-[22px]" />
        </DoneIcon>
        <h1 ref={heading} tabIndex={-1} className={H1}>
          {callHeading(slotFromView(receipt.slot), now, zone)}
        </h1>
        <p className={SUB}>On {phone}.</p>
        {token && noteOpen && (
          <div className="mb-3">
            <AreaField
              id="enquiry-note"
              label="Note for the caller"
              hint={words.noteHint}
              rows={3}
              maxLength={CALLBACK_NOTE_MAX}
              value={noteDraft}
              error={noteError}
              disabled={busy === "note"}
              onChange={(e) => {
                setNoteDraft(e.target.value);
                setNoteError(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setNoteOpen(false);
                  focus("noteButton");
                }
              }}
            />
            <div className="mt-2.5 flex gap-2">
              <AppButton size="sm" loading={busy === "note"} onClick={() => void saveNote()}>
                Save note
              </AppButton>
              <AppButton
                size="sm"
                variant="ghost"
                disabled={busy === "note"}
                onClick={() => {
                  setNoteOpen(false);
                  focus("noteButton");
                }}
              >
                Cancel
              </AppButton>
            </div>
          </div>
        )}
        {token && !noteOpen && note && (
          <div className="bg-soft mb-3 flex items-start gap-3 rounded-[18px] py-3 pr-2.5 pl-3.5 text-sm leading-[1.45]">
            <span className="bg-card grid size-8 shrink-0 place-items-center rounded-full">
              <Pencil aria-hidden className="size-[15px]" />
            </span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <b className="block font-semibold">Your note for the caller</b>
              {note}
            </span>
            <AppButton
              id="enquiry-noteButton"
              size="sm"
              variant="ghost"
              aria-label="Edit your note for the caller"
              onClick={openNote}
            >
              Edit
            </AppButton>
          </div>
        )}
        {token && (
          <div className="flex flex-col gap-2">
            {!noteOpen && !note && (
              <AppButton
                id="enquiry-noteButton"
                variant="tertiary"
                icon={Pencil}
                className="w-full"
                onClick={openNote}
              >
                Add a note for the caller
              </AppButton>
            )}
            <AppButton variant="ghost" className="w-full" onClick={startChange}>
              Change the number
            </AppButton>
            <AppButton variant="destructive" className="w-full" onClick={() => setCancelOpen(true)}>
              Cancel the call
            </AppButton>
          </div>
        )}
        {altChat}
        <ConfirmDialog
          open={cancelOpen}
          onOpenChange={setCancelOpen}
          title="Cancel the call?"
          description={`We will not call ${phone}.`}
          actionLabel="Cancel the call"
          cancelLabel="Keep the call"
          busyLabel="Cancelling"
          destructive
          icon={Phone}
          busy={busy === "cancel"}
          onConfirm={() => void cancelCall()}
        >
          <p className="text-mute mt-3 text-sm leading-normal">
            {chat
              ? "You can ask for a call again from this page, or chat with us on WhatsApp at any time."
              : "You can ask for a call again from this page."}
          </p>
        </ConfirmDialog>
      </>
    );
  }

  function emailBody(receipt: Extract<EnquiryReceipt, { path: "email" }>) {
    return (
      <>
        <DoneIcon>
          <Mail className="size-[22px]" />
        </DoneIcon>
        <h1 ref={heading} tabIndex={-1} className={H1}>
          {replyHeading(new Date(receipt.replyBy), now, zone)}
        </h1>
        <p className={SUB}>To {receipt.email}.</p>
        <AppButton variant="ghost" className="w-full" onClick={sendAnother}>
          Send another message
        </AppButton>
        {altChat}
      </>
    );
  }

  function formBody() {
    const call = path === "call";
    const whenError = errors.when ?? (call && !whenOffered ? AFTERNOON_GONE : undefined);
    const bad = Object.keys(errors).length;
    const grade = words.grades ? (
      <SelectField
        id="enquiry-grade"
        name="grade"
        label="Grade (optional)"
        hint="Pick a grade"
        groups={GRADE_GROUPS}
        value={values.grade}
        error={errors.grade}
        disabled={pending}
        onChange={(e) => update("grade", e.target.value)}
      />
    ) : null;
    const reply = replyBy(now, view.responseMinutes, view.hours, zone);
    return (
      <>
        <h1 ref={heading} tabIndex={-1} className={H1}>
          {changing ? "Change your call" : words.title}
        </h1>
        <p className={SUB}>
          {changing
            ? "We update the request you sent, so you still get one call."
            : chat
              ? words.sub
              : words.subNoWhatsApp}
        </p>
        {!changing && chat && (
          <>
            <WhatsAppHero href={chat} />
            <p className={CAPTION}>Opens WhatsApp with a message to {shownNumber}</p>
            <div className="text-mute mt-5 mb-3.5 flex items-center gap-3 text-[13px]">
              <span aria-hidden className="bg-line h-px flex-1" />
              or
              <span aria-hidden className="bg-line h-px flex-1" />
            </div>
          </>
        )}
        {!changing && (
          <Segmented
            label="How we get back to you"
            options={PATHS}
            value={path}
            onChange={choosePath}
            disabled={pending}
          />
        )}
        <form
          ref={form}
          noValidate
          onSubmit={submit}
          aria-label={call ? "Ask for a call back" : "Send us an email"}
          className="flex flex-col gap-1.5"
        >
          {call ? (
            <>
              <Field
                id="enquiry-phone"
                name="phone"
                type="tel"
                label="Your phone number"
                prefix="+260"
                hint="97 555 0142"
                autoComplete="tel-national"
                inputMode="tel"
                value={values.phone}
                error={errors.phone}
                disabled={pending}
                onChange={(e) => update("phone", e.target.value)}
              />
              <Field
                id="enquiry-name"
                name="contactName"
                label="Your name"
                hint={words.nameHint}
                autoComplete="name"
                value={values.contactName}
                error={errors.contactName}
                disabled={pending}
                onChange={(e) => update("contactName", e.target.value)}
              />
              {!changing && grade}
              <div className="mt-4" data-bad={whenError ? "" : undefined}>
                <Chips
                  name="when"
                  legend="When suits you?"
                  options={options}
                  value={whenOffered ? values.when : null}
                  error={whenError}
                  disabled={pending}
                  onChange={(v) => update("when", v)}
                />
              </div>
              {slot && whenOffered && (
                <p className={HINT}>
                  <Clock aria-hidden className="size-3.5 shrink-0" />
                  {callHint(slot, now, zone)}
                </p>
              )}
            </>
          ) : (
            <>
              <Field
                id="enquiry-name"
                name="contactName"
                label="Your name"
                hint={words.nameHint}
                autoComplete="name"
                value={values.contactName}
                error={errors.contactName}
                disabled={pending}
                onChange={(e) => update("contactName", e.target.value)}
              />
              <Field
                id="enquiry-email"
                name="email"
                type="email"
                label="Email"
                hint={words.emailHint}
                autoComplete="email"
                inputMode="email"
                value={values.email}
                error={errors.email}
                disabled={pending}
                onChange={(e) => update("email", e.target.value)}
              />
              {words.company && (
                <Field
                  id="enquiry-company"
                  name="company"
                  label={words.company}
                  hint={words.companyHint}
                  autoComplete="organization"
                  value={values.company}
                  error={errors.company}
                  disabled={pending}
                  onChange={(e) => update("company", e.target.value)}
                />
              )}
              {grade}
              <AreaField
                id="enquiry-message"
                name="message"
                label="Your message (optional)"
                hint={words.messageHint}
                rows={3}
                maxLength={1500}
                value={values.message}
                error={errors.message}
                disabled={pending}
                onChange={(e) => update("message", e.target.value)}
              />
              <p className={HINT}>
                <Clock aria-hidden className="size-3.5 shrink-0" />
                {replyHint(reply, now, zone)}
              </p>
            </>
          )}
          {!changing && (
            <>
              <div className="mt-3.5 flex items-start gap-2.5 text-sm leading-[1.45]">
                <span className="pt-0.5">
                  <KitCheckbox
                    id="enquiry-consent"
                    checked={consent}
                    onChange={() => setConsent((c) => !c)}
                  />
                </span>
                <label htmlFor="enquiry-consent" className="cursor-pointer">
                  {consentText(words, view.name)}
                </label>
              </div>
              <p className="text-mute mt-1.5 flex items-start gap-2 text-[13px] leading-normal">
                <Lock aria-hidden className="mt-0.5 size-[15px] shrink-0" />
                <span>
                  We use your details only to answer this enquiry.{" "}
                  <button type="button" className={LINK} onClick={() => setPrivacyOpen(true)}>
                    How we use your details
                  </button>
                </span>
              </p>
            </>
          )}
          {/* Honeypot: hidden from people and screen readers; a bot fills it in. */}
          <div aria-hidden className="absolute -left-[9999px] h-0 w-px overflow-hidden">
            <label>
              Website
              <input ref={honeypot} name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          {failure && (
            <div
              role="alert"
              className="bg-danger/8 mt-3 flex items-start gap-3 rounded-[18px] px-4 py-3.5 text-sm leading-normal"
            >
              <CircleAlert aria-hidden className="text-danger mt-0.5 size-4 shrink-0" />
              <div>
                <b className="block font-semibold">
                  {call ? "Your request did not go through." : "Your message did not go through."}
                </b>
                {failure.message ?? "Nothing is lost: your answers are still here. Try again in a moment."}
                {chat && (
                  <>
                    {" "}
                    Or{" "}
                    <a href={failedChat()} target="_blank" rel="noopener noreferrer" className={LINK}>
                      message us on WhatsApp
                    </a>
                    .
                  </>
                )}
              </div>
            </div>
          )}
          {submitted && bad > 0 && (
            <p
              role="alert"
              className="text-danger mt-3 flex items-center gap-1.5 text-[13.5px] font-semibold"
            >
              <Info aria-hidden className="size-[15px] shrink-0" />
              {bad === 1 ? "Fix the highlighted field to send." : `Fix the ${bad} highlighted fields to send.`}
            </p>
          )}
          <AppButton
            type="submit"
            size="lg"
            loading={pending}
            icon={failure ? RefreshCw : changing ? undefined : call ? Phone : Send}
            className="mt-3.5 w-full"
          >
            {pending
              ? "Sending"
              : failure
                ? "Try again"
                : changing
                  ? "Save changes"
                  : call
                    ? "Call me back"
                    : "Send message"}
          </AppButton>
          {changing && (
            <AppButton variant="ghost" className="w-full" disabled={pending} onClick={stopChange}>
              Go back
            </AppButton>
          )}
        </form>
      </>
    );
  }

  /** The WhatsApp message after a failed send carries what they typed, ready to send. */
  function failedChat(): string | undefined {
    const parts = [`Hello ${view.name}, ${words.ask}`];
    if (values.contactName.trim()) parts.push(`My name is ${values.contactName.trim()}.`);
    if (path === "email" && values.message.trim()) parts.push(values.message.trim());
    return whatsappLink(view.whatsapp, parts.join(" ")) ?? undefined;
  }

  const body = view.closed
    ? closedBody()
    : sent && receipt && !changing
      ? receipt.path === "call"
        ? callBody(receipt, sent.cancelled, sent.note)
        : emailBody(receipt)
      : formBody();

  return (
    <main className="bg-shell text-ink min-h-dvh p-4 max-md:p-2">
      <div className="bg-main rounded-panel flex min-h-[calc(100dvh-2rem)] flex-col px-4 pt-8 pb-3.5 max-md:min-h-[calc(100dvh-1rem)] max-md:rounded-[26px] max-md:px-2 max-md:pt-[18px] max-md:pb-2.5">
        <div className="mx-auto w-full max-w-[460px]">
          <section className="bg-card rounded-card px-6 pt-6 pb-[22px] max-md:px-4 max-md:py-5">
            <header className="mb-[18px] flex items-center gap-3">
              {view.platform ? (
                <span className="bg-soft grid size-10 shrink-0 place-items-center rounded-full">
                  <CompassMark className="size-6" label="BalloCRM" />
                </span>
              ) : (
                <EntityAvatar name={view.name} size={40} />
              )}
              <div className="min-w-0">
                <b className="block truncate text-[15px] font-semibold">{view.name}</b>
                {!view.closed && (
                  <small className="text-mute flex items-center gap-1.5 text-[13px]">
                    <Clock aria-hidden className="size-3.5 shrink-0" />
                    Replies within {replyWithin(view.responseMinutes)}
                  </small>
                )}
              </div>
            </header>
            {body}
          </section>
        </div>
        {!view.platform && (
          <footer className="text-mute mt-[26px] mb-3 flex items-center justify-center gap-2 text-[12.5px]">
            <CompassMark className="size-[18px]" />
            <span>Powered by BalloCRM</span>
          </footer>
        )}
      </div>
      <PrivacyDialog open={privacyOpen} onOpenChange={setPrivacyOpen} view={view} />
    </main>
  );
}

const H1 = "text-2xl leading-tight font-semibold tracking-[-0.01em] outline-none";
const SUB = "text-mute mt-1.5 mb-[18px] text-[15px] leading-normal";
const CAPTION = "text-mute mt-2 text-center text-[12.5px] leading-normal";
const HINT = "text-mute mt-1 ml-2 flex items-center gap-1.5 text-[13px]";
const LINK =
  "text-ink font-semibold underline underline-offset-[3px] hover:decoration-2 focus-visible:outline-ink";

function DoneIcon({ soft, children }: { soft?: boolean; children: React.ReactNode }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mb-3.5 grid size-14 place-items-center rounded-full",
        soft ? "bg-soft text-ink" : "bg-ink text-shell",
      )}
    >
      {children}
    </span>
  );
}

/** WhatsApp's mark, drawn in the icon set's line style. */
function WhatsAppGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z" />
      <path d="M9.5 9.5c.5 2 2 3.5 4 4l1-1 2 1c-.3 1-1 1.5-2 1.5-3 0-6-3-6-6 0-1 .5-1.7 1.5-2l1 2z" />
    </svg>
  );
}

/** The page's one lime element: a link that opens WhatsApp with a message ready to send. */
function WhatsAppHero({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="bg-signal text-signal-fg group focus-visible:outline-ink inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-full pr-[26px] pl-1.5 text-[15px] font-semibold transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.97]"
    >
      <span className="bg-signal-fg text-signal grid size-10 shrink-0 place-items-center rounded-full transition-transform duration-200 group-hover:rotate-[-8deg]">
        <WhatsAppGlyph className="size-4" />
      </span>
      <span className="flex-1 text-center">Chat on WhatsApp</span>
    </a>
  );
}

/** "How we use your details": the short version, as a sheet on a phone. */
function PrivacyDialog({
  open,
  onOpenChange,
  view,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: EnquiryView;
}) {
  const w = view.words;
  const rows: [string, string][] = [
    ["What we keep", w.keeps],
    [
      "Why",
      "To answer your enquiry. You asked us to contact you, which data protection law allows.",
    ],
    [
      "Who sees it",
      `The ${view.name} ${w.team}, in their ${w.records} (BalloCRM). We do not sell your details or pass them on.`,
    ],
    [capitalise(w.consent), "Only if you tick the box. Reply STOP to any of them and they stop."],
    [
      "Your rights",
      "Ask to see, correct or delete your details at any time by replying to any message from us. We answer within 30 days.",
    ],
  ];
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/30" />
        <Dialog.Content className="bg-card text-ink data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed z-50 overflow-y-auto p-6 shadow-[0_30px_80px_rgb(0_0_0/0.25)] duration-200 max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[86dvh] max-md:rounded-t-[28px] max-md:pb-[max(24px,env(safe-area-inset-bottom))] md:top-1/2 md:left-1/2 md:max-h-[86dvh] md:w-[calc(100vw-24px)] md:max-w-[520px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[28px]">
          <Dialog.Close
            aria-label="Close"
            className="bg-soft hover:bg-line absolute top-4 right-4 grid size-9 place-items-center rounded-full transition-colors"
          >
            <X aria-hidden className="size-4" />
          </Dialog.Close>
          <Dialog.Title className="pr-10 text-xl font-semibold">
            How {view.name} uses your details
          </Dialog.Title>
          <Dialog.Description className="text-mute mt-1.5 text-sm">
            The short version. Ask us if anything is unclear.
          </Dialog.Description>
          <dl className="mt-5 flex flex-col gap-3.5">
            {rows.map(([term, text]) => (
              <div key={term}>
                <dt className="text-[13px] font-semibold">{term}</dt>
                <dd className="text-mute mt-0.5 text-sm leading-normal">{text}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 flex justify-end max-md:flex-col">
            <Dialog.Close asChild>
              <AppButton>Close</AppButton>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
