"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowLeft, ArrowUpRight, Search, UserPlus } from "lucide-react";
import Link from "next/link";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { LoaderPill } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";
import {
  addContactAction,
  searchAccountsAction,
  searchContactsAction,
} from "@/modules/messages/actions";
import {
  CHANNEL_LABEL,
  MESSAGE_CHANNELS,
  type AccountOption,
  type ContactChoice,
  type LeadChoice,
  type PickerResults,
} from "@/modules/messages/types";

import { CHANNEL_ICON } from "./thread-view";

const field =
  "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";

/**
 * New message: search contacts or accounts; each shows the channels it can receive. Matching
 * leads are listed under them with a link to the lead's own conversation (E13-47). Someone not on
 * file yet can be added as a contact here, then messaged at once.
 */
export function ContactPicker({
  open,
  canAddContact,
  onClose,
  onPick,
}: {
  open: boolean;
  canAddContact: boolean;
  onClose: () => void;
  onPick: (contactId: string) => void;
}) {
  const [mode, setMode] = useState<"search" | "add">("search");
  const [q, setQ] = useState("");
  const [fromLead, setFromLead] = useState<LeadChoice | null>(null);

  useEffect(() => {
    if (!open) setMode("search");
  }, [open]);

  return (
    <DockedDrawer
      record={false}
      open={open}
      onClose={onClose}
      title={mode === "add" ? "Add a contact" : "New message"}
      subtitle={
        mode === "add"
          ? "They are saved on the account, then you can message them"
          : "Pick a contact to message"
      }
    >
      {mode === "search" ? (
        <SearchView
          open={open}
          q={q}
          setQ={setQ}
          canAddContact={canAddContact}
          onPick={onPick}
          onAdd={() => {
            setFromLead(null);
            setMode("add");
          }}
          onPickLead={(lead) => {
            setFromLead(lead);
            setMode("add");
          }}
        />
      ) : (
        <AddContactForm
          initialName={fromLead?.contactName ?? q}
          lead={fromLead}
          onBack={() => setMode("search")}
          onAdded={onPick}
        />
      )}
    </DockedDrawer>
  );
}

function SearchView({
  open,
  q,
  setQ,
  canAddContact,
  onPick,
  onAdd,
  onPickLead,
}: {
  open: boolean;
  q: string;
  setQ: (q: string) => void;
  canAddContact: boolean;
  onPick: (contactId: string) => void;
  onAdd: () => void;
  onPickLead: (lead: LeadChoice) => void;
}) {
  const [results, setResults] = useState<PickerResults | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const n = ++seq.current;
    const t = setTimeout(
      async () => {
        const r = await searchContactsAction(q);
        if (n !== seq.current) return;
        if (r.ok) {
          setResults(r.data);
          setFailed(false);
        } else {
          setFailed(true);
          notify.error(r.error.message);
        }
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [q, open]);

  const contacts = results?.contacts ?? [];
  const leads = results?.leads ?? [];

  return (
    <>
      <label className="bg-soft flex h-11 shrink-0 items-center gap-2 rounded-full px-4">
        <Search aria-hidden className="text-mute size-4 shrink-0" />
        <span className="sr-only">Search contacts or accounts</span>
        <input
          ref={input}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a contact or account"
          className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>

      {results === null && !failed ? (
        <LoaderPill label="Loading contacts" />
      ) : failed ? (
        <p className="text-mute text-sm">
          Contacts didn&apos;t load. Change the search to try again.
        </p>
      ) : (
        <>
          {leads.length > 0 && (
            <section aria-labelledby="picker-leads" className="flex flex-col gap-1">
              <h3
                id="picker-leads"
                className="text-mute px-2.5 pt-2 text-xs font-semibold tracking-wide uppercase"
              >
                Leads
              </h3>
              <p className="text-mute px-2.5 text-xs">
                {canAddContact
                  ? "Pick a lead to save them as a contact, then message them."
                  : "Leads are messaged once they are a contact on an account."}
              </p>
              <ul className="flex flex-col gap-0.5" aria-label="Leads">
                {leads.map((l) => (
                  <li
                    key={l.id}
                    className="hover:bg-soft flex items-center gap-1 rounded-2xl pr-2.5 transition-colors"
                  >
                    <button
                      type="button"
                      disabled={!canAddContact}
                      onClick={() => onPickLead(l)}
                      aria-label={`Message ${l.contactName}, ${l.company}`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2.5 text-left disabled:cursor-default"
                    >
                      <EntityAvatar name={l.contactName} size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {l.contactName}
                        </span>
                        <span className="text-mute block truncate text-xs">
                          {l.company} · {LEAD_STATUS_LABEL[l.status]}
                        </span>
                      </span>
                    </button>
                    <Link
                      href={`/leads?open=${l.id}`}
                      aria-label={`Open lead ${l.contactName}`}
                      className="text-mute hover:text-ink inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold"
                    >
                      Open lead
                      <ArrowUpRight aria-hidden className="size-3.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {contacts.length === 0 ? (
            <p className="text-mute py-4 text-center text-sm">
              {q ? `No contacts match "${q}".` : "No contacts yet."}
              {canAddContact ? " Add them as a contact to message them." : ""}
            </p>
          ) : (
            <>
              {leads.length > 0 && (
                <h3 className="text-mute px-2.5 pt-2 text-xs font-semibold tracking-wide uppercase">
                  Contacts
                </h3>
              )}
              <ul className="flex flex-col gap-0.5" aria-label="Contacts">
                {contacts.map((c) => (
                  <li key={c.id}>
                    <ContactRow contact={c} onPick={() => onPick(c.id)} />
                  </li>
                ))}
              </ul>
            </>
          )}

          {canAddContact && (
            <div className="border-line mt-auto border-t pt-3">
              <AppButton variant="secondary" icon={UserPlus} onClick={onAdd} className="w-full">
                Add a contact
              </AppButton>
            </div>
          )}
        </>
      )}
    </>
  );
}

function ContactRow({ contact: c, onPick }: { contact: ContactChoice; onPick: () => void }) {
  const none = !c.channels.sms && !c.channels.email;
  return (
    <button
      type="button"
      disabled={none}
      onClick={onPick}
      className="hover:bg-soft flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
    >
      <EntityAvatar name={c.name} size={40} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{c.name}</span>
        <span className="text-mute block truncate text-xs">
          {c.title ? `${c.title} · ` : ""}
          {c.accountName}
          {none ? " · No phone or email on file" : ""}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1" aria-label={channelsLabel(c)}>
        {MESSAGE_CHANNELS.map((ch) => {
          const Icon = CHANNEL_ICON[ch];
          return (
            <span
              key={ch}
              aria-hidden
              title={`${CHANNEL_LABEL[ch]}${c.channels[ch] ? "" : " (not on file)"}`}
              className={cn(
                "grid size-7 place-items-center rounded-full",
                c.channels[ch] ? "bg-soft text-ink" : "text-mute opacity-35",
              )}
            >
              <Icon className="size-3.5" />
            </span>
          );
        })}
      </span>
    </button>
  );
}

function channelsLabel(c: ContactChoice): string {
  const on = MESSAGE_CHANNELS.filter((ch) => c.channels[ch]).map((ch) => CHANNEL_LABEL[ch]);
  return on.length ? `Can receive ${on.join(", ")}` : "No phone or email on file";
}

type FormErrors = Partial<
  Record<"accountId" | "firstName" | "lastName" | "phone" | "email", string>
>;

function AddContactForm({
  initialName,
  lead = null,
  onBack,
  onAdded,
}: {
  initialName: string;
  lead?: LeadChoice | null;
  onBack: () => void;
  onAdded: (contactId: string) => void;
}) {
  const words = initialName.trim().split(/\s+/).filter(Boolean);
  const [firstName, setFirstName] = useState(words[0] ?? "");
  const [lastName, setLastName] = useState(words.slice(1).join(" "));
  const [phone, setPhone] = useState(lead?.phone ?? "");
  const [email, setEmail] = useState(lead?.email ?? "");
  const [account, setAccount] = useState<AccountOption | null>(null);
  const [accountQ, setAccountQ] = useState(lead?.company ?? "");
  const [options, setOptions] = useState<AccountOption[] | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [pending, start] = useTransition();
  const firstRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  useEffect(() => {
    if (account) return;
    const n = ++seq.current;
    const t = setTimeout(
      async () => {
        const r = await searchAccountsAction(accountQ);
        if (n !== seq.current) return;
        setOptions(r.ok ? r.data : []);
      },
      accountQ ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [accountQ, account]);

  const submit = () => {
    const missing: FormErrors = {};
    if (!account) missing.accountId = "Pick an account.";
    if (!firstName.trim()) missing.firstName = "Enter a first name.";
    if (!lastName.trim()) missing.lastName = "Enter a last name.";
    if (!phone.trim() && !email.trim()) {
      missing.phone = "Add a phone or an email, so there is a way to message them.";
    }
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    start(async () => {
      const r = await addContactAction({
        accountId: account!.id,
        firstName,
        lastName,
        phone,
        email,
      });
      if (!r.ok) {
        const fields = r.error.fields ?? {};
        const next: FormErrors = {};
        for (const k of ["accountId", "firstName", "lastName", "phone", "email"] as const) {
          if (fields[k]) next[k] = fields[k];
        }
        if (Object.keys(next).length) setErrors(next);
        else notify.error(r.error.message);
        return;
      }
      notify.success(`${firstName.trim()} ${lastName.trim()} added to ${account!.name}`);
      onAdded(r.data.id);
    });
  };

  const err = (k: keyof FormErrors) =>
    errors[k] ? (
      <span id={`add-${k}-error`} className="text-danger text-xs">
        {errors[k]}
      </span>
    ) : null;
  const clear = (k: keyof FormErrors) =>
    setErrors((e) => {
      if (!e[k]) return e;
      const rest = { ...e };
      delete rest[k];
      return rest;
    });

  return (
    <form
      className="flex flex-col gap-3"
      aria-label="Add a contact"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold" id="add-account-label">
          Account
        </span>
        {account ? (
          <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-sm">
            <span className="truncate font-semibold">{account.name}</span>
            <button
              type="button"
              onClick={() => {
                setAccount(null);
                setAccountQ("");
              }}
              className="text-mute shrink-0 text-xs font-semibold underline underline-offset-2"
            >
              Change
            </button>
          </div>
        ) : (
          <>
            <input
              aria-labelledby="add-account-label"
              aria-describedby={errors.accountId ? "add-accountId-error" : undefined}
              placeholder="Search an account"
              value={accountQ}
              aria-invalid={!!errors.accountId || undefined}
              onChange={(e) => setAccountQ(e.target.value)}
              className={cn(field, errors.accountId && "border-danger")}
            />
            {options === null ? (
              <LoaderPill label="Loading accounts" />
            ) : options.length === 0 ? (
              <p className="text-mute text-xs">
                {accountQ
                  ? `No account you can edit matches "${accountQ}".`
                  : "No accounts you can add contacts to."}
              </p>
            ) : (
              <ul aria-label="Accounts" className="flex flex-col gap-0.5">
                {options.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setAccount(a);
                        clear("accountId");
                      }}
                      className="hover:bg-soft w-full truncate rounded-xl px-3 py-2 text-left text-sm"
                    >
                      {a.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {err("accountId")}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="add-firstName" className="text-[13px] font-semibold">
            First name
          </label>
          <input
            id="add-firstName"
            aria-describedby={errors.firstName ? "add-firstName-error" : undefined}
            ref={firstRef}
            value={firstName}
            autoComplete="off"
            aria-invalid={!!errors.firstName || undefined}
            onChange={(e) => {
              setFirstName(e.target.value);
              clear("firstName");
            }}
            className={cn(field, errors.firstName && "border-danger")}
          />
          {err("firstName")}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="add-lastName" className="text-[13px] font-semibold">
            Last name
          </label>
          <input
            id="add-lastName"
            aria-describedby={errors.lastName ? "add-lastName-error" : undefined}
            value={lastName}
            autoComplete="off"
            aria-invalid={!!errors.lastName || undefined}
            onChange={(e) => {
              setLastName(e.target.value);
              clear("lastName");
            }}
            className={cn(field, errors.lastName && "border-danger")}
          />
          {err("lastName")}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="add-phone" className="text-[13px] font-semibold">
            Phone
          </label>
          <input
            id="add-phone"
            aria-describedby={errors.phone ? "add-phone-error" : undefined}
            type="tel"
            inputMode="tel"
            placeholder="97 123 4567"
            value={phone}
            aria-invalid={!!errors.phone || undefined}
            onChange={(e) => {
              setPhone(e.target.value);
              clear("phone");
            }}
            className={cn(field, errors.phone && "border-danger")}
          />
          {err("phone")}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="add-email" className="text-[13px] font-semibold">
            Email
          </label>
          <input
            id="add-email"
            aria-describedby={errors.email ? "add-email-error" : undefined}
            type="email"
            placeholder="name@company.zm"
            value={email}
            aria-invalid={!!errors.email || undefined}
            onChange={(e) => {
              setEmail(e.target.value);
              clear("email");
              clear("phone");
            }}
            className={cn(field, errors.email && "border-danger")}
          />
          {err("email")}
        </div>
      </div>
      <p className="text-mute text-xs">
        A phone number turns on SMS and WhatsApp, an email turns on Email. Set their role and
        influence on the account later.
      </p>

      <div className="border-line mt-1 flex justify-between gap-2.5 border-t pt-4">
        <AppButton variant="secondary" icon={ArrowLeft} onClick={onBack}>
          Back
        </AppButton>
        <AppButton type="submit" loading={pending}>
          Add and message
        </AppButton>
      </div>
    </form>
  );
}
