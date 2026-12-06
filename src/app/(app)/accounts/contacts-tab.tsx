"use client";

import { useWord } from "@/components/industry/industry-provider";
import { useRef, useState, useTransition } from "react";
import {
  ClipboardPaste,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  PhoneCall,
  Plus,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";

import { FilledNote, useFill } from "@/components/assist/form-assist";
import { FORM_VIEW, InputViews, PasteView, useAssistFill } from "@/components/assist/input-views";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { CustomFieldInputs } from "@/components/customfields/custom-field-inputs";
import { CustomFieldValues } from "@/components/customfields/custom-field-values";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { DuplicateWarning } from "@/components/duplicates/duplicate-warning";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { MaterialPicker } from "@/components/materials/deal-materials";
import { ObjectionPicker } from "@/components/playbook/deal-playbook";
import { TemplatePicker } from "@/components/templates/template-picker";
import { cn } from "@/lib/utils";
import {
  createContactAction,
  deleteContactAction,
  updateContactAction,
} from "@/modules/accounts/actions";
import { formatPhone } from "@/modules/accounts/service";
import { CONTACT_FIELDS } from "@/modules/assist/types";
import { checkDuplicatesAction, fillBlanksAction } from "@/modules/duplicates/actions";
import type { DuplicateMatch } from "@/modules/duplicates/queries";
import { callContactAction, smsContactAction } from "@/modules/integrations/actions";
import { SMS_MAX } from "@/modules/integrations/types";
import { smsSizeLabel, unfilledFieldsError } from "@/modules/templates/service";
import { STANCE_LABEL, STANCES, type ContactRow } from "@/modules/accounts/types";

/** What the page loaded for the tab: the contacts, or an error. */
export type ContactsState = ContactRow[] | "error";

const STANCE_DOT = {
  SUPPORTER: "bg-emerald-600",
  NEUTRAL: "bg-bar2",
  SKEPTIC: "bg-danger",
} as const;

/** Stance as text with a coloured dot: never colour alone (design system, accessibility). */
function StanceBadge({ stance }: { stance: ContactRow["stance"] }) {
  return (
    <span className="border-line bg-card inline-flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-xs font-semibold">
      <span aria-hidden className={cn("size-2 rounded-full", STANCE_DOT[stance])} />
      {STANCE_LABEL[stance]}
    </span>
  );
}

function InfluenceDots({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-1" title={`Influence ${value} of 5`}>
      <span className="sr-only">Influence {value} of 5</span>
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          aria-hidden
          className={cn("size-1.5 rounded-full", n <= value ? "bg-ink" : "bg-line")}
        />
      ))}
    </span>
  );
}

const fullName = (c: Pick<ContactRow, "firstName" | "lastName">) => `${c.firstName} ${c.lastName}`;

/**
 * Account 360 Contacts tab (E2-03): the buying contacts with their influence and stance.
 * Owners and managers add, edit and delete; others see the list read-only.
 */
export function ContactsTab({
  accountId,
  contacts,
  canEdit,
  canContact = false,
  loading,
  onRetry,
  single = false,
}: {
  /** E21-01: a person's own details: they are the only contact, so there is no Add. */
  single?: boolean;
  accountId: string;
  contacts: ContactsState;
  canEdit: boolean;
  /** Call and SMS (E9-06): the roles that can log engagement. */
  canContact?: boolean;
  loading: boolean;
  onRetry: () => void;
}) {
  const w = useWord();
  const [editing, setEditing] = useState<ContactRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<ContactRow | null>(null);
  const [busy, startBusy] = useTransition();
  const router = useRouter();

  if (loading) return <GhostRows count={3} />;
  if (contacts === "error") {
    return (
      <ErrorState title="Contacts didn't load" text="Try again in a moment." onRetry={onRetry} />
    );
  }
  if (editing) {
    return (
      <ContactForm
        accountId={accountId}
        contact={editing === "new" ? null : editing}
        onDone={() => setEditing(null)}
      />
    );
  }

  function remove() {
    if (!deleting) return;
    const name = fullName(deleting);
    startBusy(async () => {
      const res = await deleteContactAction(deleting.id);
      if (res.ok) {
        notify.success(`${name} deleted`);
        setDeleting(null);
        router.refresh();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {canEdit && !(single && contacts.length > 0) && (
        <div className="flex justify-end">
          <AppButton variant="tertiary" size="sm" icon={Plus} onClick={() => setEditing("new")}>
            {`Add ${w("contact", { lower: true })}`}
          </AppButton>
        </div>
      )}

      {contacts.length === 0 ? (
        <EmptyState
          title={`No ${w("contact", { plural: true, lower: true })} yet`}
          text={
            canEdit
              ? "Add the people here: who they are, how much say they have and where they stand."
              : `The ${w("account", { lower: true })} owner hasn't added any yet.`
          }
          actions={null}
        />
      ) : (
        <ul aria-label={w("contact", { plural: true })} className="flex flex-col gap-2">
          {contacts.map((c) => (
            <li key={c.id} className="bg-soft flex flex-col gap-2 rounded-2xl p-3.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 leading-tight">
                  <p className="truncate text-[15px] font-semibold">{fullName(c)}</p>
                  {c.title && <p className="text-mute truncate text-[13px]">{c.title}</p>}
                </div>
                {canEdit && (
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      aria-label={`Edit ${fullName(c)}`}
                      onClick={() => setEditing(c)}
                      className="hover:bg-card grid size-8 place-items-center rounded-full transition-colors"
                    >
                      <Pencil aria-hidden className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${fullName(c)}`}
                      onClick={() => setDeleting(c)}
                      className="hover:bg-card text-danger grid size-8 place-items-center rounded-full transition-colors"
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
                <StanceBadge stance={c.stance} />
                <InfluenceDots value={c.influence} />
              </div>
              {(c.email || c.phone) && (
                <div className="text-mute flex flex-col gap-1 text-[13px]">
                  {c.email && (
                    <a
                      href={`mailto:${c.email}`}
                      className="hover:text-ink flex items-center gap-2 truncate"
                    >
                      <Mail aria-hidden className="size-3.5 shrink-0" />
                      {c.email}
                    </a>
                  )}
                  {c.phone && (
                    <a href={`tel:${c.phone}`} className="hover:text-ink flex items-center gap-2">
                      <Phone aria-hidden className="size-3.5 shrink-0" />
                      {formatPhone(c.phone)}
                    </a>
                  )}
                </div>
              )}
              <CustomFieldValues
                entity="CONTACT"
                values={c.customFields}
                className="grid grid-cols-2 gap-2 text-[13px]"
              />
              {canContact && <ContactComms contact={c} />}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting ? `Delete ${fullName(deleting)}?` : ""}
        description="They will be removed from this account. The change is kept in the audit log."
        actionLabel="Delete"
        busyLabel="Deleting…"
        destructive
        busy={busy}
        onConfirm={remove}
      />
    </div>
  );
}

/**
 * Call and SMS buttons (E9-06). Without a phone number both are disabled and say why. A call
 * goes through the telephony adapter and lands on the timeline with its duration; an SMS goes
 * through BalloAds and shows Queued until the delivery receipt marks it Sent.
 */
function ContactComms({ contact }: { contact: ContactRow }) {
  const router = useRouter();
  const [composing, setComposing] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [calling, startCall] = useTransition();
  const [sending, startSend] = useTransition();
  const name = fullName(contact);
  const noPhone = !contact.phone;
  const why = noPhone ? "Add a phone number to call or text" : undefined;

  function call() {
    startCall(async () => {
      const res = await callContactAction(contact.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      const { duration } = res.data;
      notify.success(
        duration ? `Call with ${name} logged · ${duration}` : `Call with ${name} logged`,
      );
      router.refresh();
    });
  }

  function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A template field with no value holds the send and is named (E14-04).
    const unfilled = unfilledFieldsError(message);
    if (unfilled) {
      setError(unfilled);
      return;
    }
    startSend(async () => {
      const res = await smsContactAction(contact.id, { message });
      if (!res.ok) {
        setError(res.error.fields?.message ?? null);
        notify.error(res.error.fields?.message ?? res.error.message);
        return;
      }
      notify.success(`SMS to ${name} queued`);
      setMessage("");
      setError(null);
      setComposing(false);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        <AppButton
          variant="tertiary"
          size="sm"
          icon={PhoneCall}
          disabled={noPhone || calling}
          loading={calling}
          onClick={call}
          title={why}
          aria-label={`Call ${name}`}
        >
          {calling ? "Calling…" : "Call"}
        </AppButton>
        <AppButton
          variant="tertiary"
          size="sm"
          icon={MessageSquare}
          disabled={noPhone}
          onClick={() => setComposing((v) => !v)}
          title={why}
          aria-label={`SMS ${name}`}
          aria-expanded={composing}
        >
          SMS
        </AppButton>
        {noPhone && <span className="text-mute self-center text-xs">No phone number</span>}
      </div>
      {composing && (
        <form onSubmit={send} className="flex flex-col gap-1.5" noValidate>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <label htmlFor={`sms-${contact.id}`} className="text-[13px] font-semibold">
              Message to {name}
            </label>
          </div>
          <TemplatePicker
            channel="SMS"
            subject={{ type: "contact", id: contact.id }}
            onInsert={(t) => {
              setMessage(t.body.slice(0, SMS_MAX));
              setError(
                t.missing.length
                  ? `This record has no ${t.missing.map((m) => m.label).join(", ")}. Replace the {{...}} in the message before sending.`
                  : null,
              );
            }}
          />
          <MaterialPicker
            contactId={contact.id}
            onInsert={(link) => {
              setMessage((m) => `${m.trimEnd()}${m.trim() ? " " : ""}${link}`.slice(0, SMS_MAX));
              setError(null);
            }}
          />
          <ObjectionPicker
            onInsert={(answer) => {
              setMessage((m) =>
                `${m.trimEnd()}${m.trim() ? "\n\n" : ""}${answer}`.slice(0, SMS_MAX),
              );
              setError(null);
            }}
          />
          <textarea
            id={`sms-${contact.id}`}
            name="message"
            rows={3}
            maxLength={SMS_MAX}
            value={message}
            autoFocus
            onChange={(e) => {
              setMessage(e.target.value);
              setError(null);
            }}
            aria-invalid={!!error}
            aria-describedby={`sms-${contact.id}-help`}
            className={cn(
              "bg-card w-full resize-y rounded-2xl border px-3.5 py-2.5 text-sm outline-none focus:ring-2",
              error ? "border-danger focus:ring-danger/30" : "border-line focus:ring-ink/20",
            )}
          />
          <p
            id={`sms-${contact.id}-help`}
            className={cn("pl-1 text-xs", error ? "text-danger" : "text-mute")}
          >
            {error ?? `${smsSizeLabel(message)} (up to ${SMS_MAX} characters)`}
          </p>
          <div className="flex justify-end gap-2">
            <AppButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={sending}
              onClick={() => setComposing(false)}
            >
              Cancel
            </AppButton>
            <AppButton type="submit" variant="primary" size="sm" loading={sending}>
              {sending ? "Sending…" : "Send SMS"}
            </AppButton>
          </div>
        </form>
      )}
    </div>
  );
}

type Fields = Record<string, string>;

const FIX_TOAST = "contact-form-errors";

/** Add or edit one contact. Errors come back from the server per field and show inline. */
function ContactForm({
  accountId,
  contact,
  onDone,
}: {
  accountId: string;
  contact: ContactRow | null;
  onDone: () => void;
}) {
  const w = useWord();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Fields>({});
  const [influence, setInfluence] = useState(String(contact?.influence ?? 3));
  const [stance, setStance] = useState<string>(contact?.stance ?? "NEUTRAL");
  const [saving, startSaving] = useTransition();
  // E18-04: a new contact that looks like an existing one is held until the user chooses.
  const [dupes, setDupes] = useState<{ matches: DuplicateMatch[]; input: Fields } | null>(null);
  const createAnyway = useRef(false);
  const [view, setView] = useState<string>(contact ? FORM_VIEW : "paste");
  const filler = useFill(form, CONTACT_FIELDS);
  const paste = useAssistFill("contact", (values, source) => {
    filler.apply(values, source);
    if (values.influence) setInfluence(values.influence);
    if (values.stance) setStance(values.stance);
    setView(FORM_VIEW);
  });

  /** The person is fixing a field: clear its error, and the toast so it never covers Save. */
  function fixing(name: string) {
    if (!(name in errors)) return;
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
    notify.dismiss(FIX_TOAST);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Fields;
    const input = { ...data, influence, stance };
    startSaving(async () => {
      if (!contact && !createAnyway.current) {
        const check = await checkDuplicatesAction("CONTACT", {
          email: data.email ?? "",
          phone: data.phone ?? "",
        }).catch(() => null);
        if (check?.ok && check.data.length > 0) {
          setDupes({ matches: check.data, input: data });
          return;
        }
      }
      createAnyway.current = false;
      setDupes(null);
      const res = contact
        ? await updateContactAction(contact.id, input)
        : await createContactAction(accountId, input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(contact ? "Contact saved" : "Contact added");
        router.refresh();
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        setView(FORM_VIEW);
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) => fixing(e.target instanceof HTMLInputElement ? e.target.name : "")}
      noValidate
      className="flex flex-col gap-1"
    >
      <p className="text-[15px] font-semibold">
        {contact ? `Edit ${w("contact", { lower: true })}` : `New ${w("contact", { lower: true })}`}
      </p>
      <InputViews
        view={view}
        onViewChange={setView}
        views={
          contact
            ? []
            : [
                {
                  key: "paste",
                  label: "Paste a signature",
                  icon: ClipboardPaste,
                  content: (
                    <PasteView
                      placeholder="Paste an email signature, a business card's text or an intro email"
                      pending={paste.pending}
                      onText={(t) => paste.fill(t)}
                    />
                  ),
                },
              ]
        }
        form={
          <div className="flex flex-col gap-1">
            <FilledNote
              filled={filler.filled}
              labels={{
                firstName: "First name",
                lastName: "Last name",
                title: "Job title",
                email: "Email",
                phone: "Phone",
              }}
              onUndo={filler.undo}
            />
            <div className="grid gap-x-3 sm:grid-cols-2">
              <PillField
                name="firstName"
                label="First name"
                defaultValue={contact?.firstName}
                error={errors.firstName}
                autoFocus={!!contact}
              />
              <PillField
                name="lastName"
                label="Last name"
                defaultValue={contact?.lastName}
                error={errors.lastName}
              />
            </div>
            <PillField
              name="title"
              label="Job title (optional)"
              defaultValue={contact?.title ?? ""}
              error={errors.title}
            />
            <PillField
              name="email"
              type="email"
              label="Email (optional)"
              defaultValue={contact?.email ?? ""}
              error={errors.email}
            />
            <PillField
              name="phone"
              type="tel"
              label="Phone (optional)"
              defaultValue={contact?.phone ? formatPhone(contact.phone) : ""}
              error={errors.phone}
            />

            <Choice
              label="Influence"
              help="How much they sway the decision, 1 to 5."
              options={["1", "2", "3", "4", "5"].map((v) => ({
                value: v,
                label: v,
                aria: `Influence ${v}`,
              }))}
              value={influence}
              onChange={(v) => {
                setInfluence(v);
                fixing("influence");
              }}
              error={errors.influence}
            />
            <Choice
              label="Stance"
              options={STANCES.map((s) => ({
                value: s,
                label: STANCE_LABEL[s],
                aria: STANCE_LABEL[s],
              }))}
              value={stance}
              onChange={(v) => {
                setStance(v);
                fixing("stance");
              }}
              error={errors.stance}
            />

            <CustomFieldInputs entity="CONTACT" values={contact?.customFields} errors={errors} />
          </div>
        }
      />

      {dupes && (
        <DuplicateWarning
          kind="contact"
          matches={dupes.matches}
          busy={saving}
          onFill={(id) =>
            startSaving(async () => {
              const res = await fillBlanksAction("CONTACT", id, dupes.input).catch(() => null);
              if (!res?.ok) {
                notify.error(res?.error.message ?? "The details weren't added. Try again.");
                return;
              }
              notify.success(
                res.data.filled.length
                  ? "Details added to the existing contact"
                  : "The existing contact already has those details",
              );
              setDupes(null);
              router.refresh();
              onDone();
            })
          }
          onCreateAnyway={() => {
            createAnyway.current = true;
            form.current?.requestSubmit();
          }}
        />
      )}

      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" variant="primary" loading={saving}>
          {saving ? "Saving…" : "Save contact"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}

/** A row of pill radios (design system: chips, black when selected). */
function Choice({
  label,
  help,
  options,
  value,
  onChange,
  error,
}: {
  label: string;
  help?: string;
  options: { value: string; label: string; aria: string }[];
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1.5 pt-3">
      <span className={cn("text-[13px] font-semibold", error && "text-danger")}>{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            aria-label={o.aria}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-9 min-w-9 rounded-full px-3.5 text-sm font-semibold transition-colors",
              value === o.value ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {(error ?? help) && (
        <p className={cn("pl-1 text-xs", error ? "text-danger" : "text-mute")}>{error ?? help}</p>
      )}
    </div>
  );
}
