"use client";

import { useFeature, useVocabulary, useWord } from "@/components/industry/industry-provider";
import { withArticle } from "@/modules/industry/service";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, ExternalLink, Search } from "lucide-react";

import { FilledNote, useFill } from "@/components/assist/form-assist";
import {
  AiButton,
  FORM_VIEW,
  InputViews,
  PasteView,
  useAssistFill,
} from "@/components/assist/input-views";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { CustomFieldInputs } from "@/components/customfields/custom-field-inputs";
import { PillField } from "@/components/shared/pill-field";
import { useSectors } from "@/components/sectors/sectors-provider";
import { cn } from "@/lib/utils";
import {
  createAccountAction,
  createContactAction,
  updateAccountAction,
} from "@/modules/accounts/actions";
import { researchCompanyAction } from "@/modules/assist/actions";
import type { ResearchResult } from "@/modules/assist/research";
import { ACCOUNT_FIELDS } from "@/modules/assist/types";
import { LIFECYCLES, TIERS, type AccountEditFields } from "@/modules/accounts/types";
import { offeredSectors, sectorOptionLabel } from "@/modules/sectors/service";

const FIX_TOAST = "account-form-errors";
const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

/** A new account's starting values: no sector yet, so the rep has to pick one. */
const BLANK: AccountEditFields = {
  id: "",
  name: "",
  sector: "" as AccountEditFields["sector"],
  tier: "TIER3",
  lifecycle: "PROSPECT",
  city: null,
  website: null,
  employees: null,
  sites: 1,
  ownerId: "",
};

/**
 * Edit an account's details (first-run audit: nothing could change them, so a fresh workspace
 * could never make a Tier 1 or 2 account for ABM), or, with no account, create one (New account
 * in Quick add). Owner shows only to managers and admins; a new account is the creator's unless
 * they pick someone else.
 */
export function AccountForm({
  account: existing,
  ownerName,
  owners,
  onDone,
}: {
  /** null for a new account. */
  account: AccountEditFields | null;
  /** Shown as an option if the current owner is not assignable (for example, deactivated). */
  ownerName: string;
  owners: { id: string; name: string }[];
  onDone: () => void;
}) {
  const keyAccounts = useFeature("keyAccounts");
  const LIFECYCLE_LABEL = useVocabulary().labels.lifecycle;
  const TIER_LABEL = useVocabulary().labels.tier;
  const w = useWord();
  const { options: sectors } = useSectors();
  const router = useRouter();
  const account = existing ?? BLANK;
  const creating = existing === null;
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const [view, setView] = useState<string>(creating ? "research" : FORM_VIEW);
  const filler = useFill(form, ACCOUNT_FIELDS);
  const paste = useAssistFill("account", (values, source) => {
    filler.apply(values, source);
    setView(FORM_VIEW);
  });
  // The person the pasted text is from, added as the new account's contact when it is saved.
  const [contact, setContact] = useState<Record<string, string> | null>(null);
  const [addContact, setAddContact] = useState(true);
  const contactFill = useAssistFill(
    "contact",
    (values) => {
      setContact(values.firstName && values.lastName ? values : null);
      setAddContact(true);
    },
    { quiet: true },
  );
  function pasted(text: string) {
    paste.fill(text);
    if (creating) contactFill.fill(text);
  }

  function fixing(name: string) {
    if (!(name in errors)) return;
    setErrors((cur) => {
      const next = { ...cur };
      delete next[name];
      return next;
    });
    notify.dismiss(FIX_TOAST);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    startSaving(async () => {
      const res = creating
        ? await createAccountAction(input)
        : await updateAccountAction(account.id, input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        if (creating) {
          if (contact && addContact) {
            const added = await createContactAction(res.data.id, contact).catch(() => null);
            if (added?.ok) {
              notify.success(
                `Account created, with ${contact.firstName} ${contact.lastName} as a contact`,
              );
            } else {
              notify.success("Account created");
              notify.error(
                `${contact.firstName} ${contact.lastName} wasn't added as a contact: ${added?.error.message ?? "try again from Contacts"}`,
              );
            }
          } else {
            notify.success("Account created");
          }
          router.push(`/accounts?open=${res.data.id}`);
          return;
        }
        notify.success("Account saved");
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

  const select = (
    name: string,
    label: string,
    value: string,
    options: [string, string][],
    placeholder?: string,
  ) => (
    <label className="flex flex-col gap-1.5 pt-3">
      <span className={cn("text-[13px] font-semibold", errors[name] && "text-danger")}>
        {label}
      </span>
      <select
        name={name}
        defaultValue={value}
        className={cn(SELECT, errors[name] && "border-danger")}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {errors[name] && <span className="text-danger pl-1 text-xs">{errors[name]}</span>}
    </label>
  );

  return (
    <form
      ref={form}
      aria-label={`${creating ? "New" : "Edit"} ${w("account", { lower: true })}`}
      onSubmit={submit}
      onChange={(e) =>
        fixing(e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "")
      }
      noValidate
      className="flex flex-col gap-1"
    >
      {/* A new account's drawer is already titled "New account". */}
      {!creating && (
        <p className="text-[15px] font-semibold">{`Edit ${w("account", { lower: true })}`}</p>
      )}
      <InputViews
        view={view}
        onViewChange={setView}
        views={
          creating
            ? [
                {
                  key: "research",
                  label: "Research by name",
                  icon: Search,
                  content: (
                    <ResearchView
                      onValues={(values, source) => {
                        filler.apply(values, source);
                      }}
                      onDone={() => setView(FORM_VIEW)}
                    />
                  ),
                },
                {
                  key: "paste",
                  label: "Paste text",
                  icon: ClipboardPaste,
                  content: (
                    <PasteView
                      placeholder="Paste an email, a signature or text from their website"
                      pending={paste.pending || contactFill.pending}
                      onText={pasted}
                    />
                  ),
                },
              ]
            : []
        }
        form={
          <div className="flex flex-col gap-1">
            <FilledNote
              filled={filler.filled}
              labels={{
                name: "Name",
                website: "Website",
                city: "City",
                employees: "Employees",
                sites: "Sites",
              }}
              onUndo={filler.undo}
            />
            {creating && contact && (
              <label className="bg-soft flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[13px]">
                <input
                  type="checkbox"
                  checked={addContact}
                  onChange={(e) => setAddContact(e.target.checked)}
                  className="accent-ink mt-0.5 size-4"
                />
                <span>
                  <span className="font-semibold">
                    Also add {contact.firstName} {contact.lastName} as a contact
                  </span>
                  <span className="text-mute block">
                    {[contact.title, contact.email, contact.phone].filter(Boolean).join(" · ") ||
                      "Found in the text you pasted"}
                  </span>
                </span>
              </label>
            )}
            <PillField name="name" label="Name" defaultValue={account.name} error={errors.name} />
            {select(
              "sector",
              w("sector"),
              account.sector,
              offeredSectors(sectors, account.sector).map((s) => [s.key, sectorOptionLabel(s)]),
              creating ? `Pick ${withArticle(w("sector", { lower: true }))}` : undefined,
            )}
            <div className="grid gap-x-3 sm:grid-cols-2">
              {select(
                "tier",
                "Tier",
                account.tier,
                TIERS.map((t) => [t, TIER_LABEL[t]]),
              )}
              {select(
                "lifecycle",
                "Lifecycle",
                account.lifecycle,
                LIFECYCLES.map((l) => [l, LIFECYCLE_LABEL[l]]),
              )}
            </div>
            {keyAccounts && (
              <p className="text-mute pt-1 pl-1 text-xs">
                {`${TIER_LABEL.TIER1} and ${TIER_LABEL.TIER2} ${w("account", { plural: true, lower: true })} are strategic: they show on the key ${w("account", { plural: true, lower: true })} tab.`}
              </p>
            )}
            {owners.length > 0 &&
              select("ownerId", "Owner", account.ownerId, [
                ...(creating
                  ? ([["", "You"]] as [string, string][])
                  : owners.some((o) => o.id === account.ownerId)
                    ? []
                    : ([[account.ownerId, ownerName]] as [string, string][])),
                ...owners.map((o): [string, string] => [o.id, o.name]),
              ])}
            <div className="grid gap-x-3 sm:grid-cols-2">
              <PillField
                name="city"
                label="City (optional)"
                defaultValue={account.city ?? ""}
                error={errors.city}
              />
              <PillField
                name="website"
                label="Website (optional)"
                defaultValue={account.website ?? ""}
                error={errors.website}
              />
              <PillField
                name="employees"
                label="Employees (optional)"
                inputMode="numeric"
                defaultValue={account.employees?.toString() ?? ""}
                error={errors.employees}
              />
              <PillField
                name="sites"
                label="Sites"
                inputMode="numeric"
                defaultValue={String(account.sites)}
                error={errors.sites}
              />
            </div>
            <CustomFieldInputs entity="ACCOUNT" values={account.customFields} errors={errors} />
          </div>
        }
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {`${creating ? "Create" : "Save"} ${w("account", { lower: true })}`}
        </AppButton>
      </DrawerActions>
    </form>
  );
}

/**
 * Research by name: the company's own site, read into the form. Shows which page the values
 * came from and the other matches, so the person can switch to the right company.
 */
function ResearchView({
  onValues,
  onDone,
}: {
  onValues: (values: Record<string, string>, source: "brutus" | "rules") => void;
  onDone: () => void;
}) {
  const w = useWord();
  const [name, setName] = useState("");
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [pending, start] = useTransition();

  function research(pickUrl?: string) {
    if (name.trim().length < 2) {
      notify.info("Type the company's name.");
      return;
    }
    start(async () => {
      const res = await researchCompanyAction(name, pickUrl);
      if (!res.ok) return void notify.error(res.error.message);
      setResult(res.data);
      onValues(res.data.values, res.data.source);
      if (res.data.unavailable) notify.info(res.data.unavailable);
    });
  }

  return (
    <div className="flex flex-col gap-2.5">
      <input
        aria-label={`${w("account")} name`}
        placeholder={`${w("account")} name`}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            research();
          }
        }}
        className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
      />
      <AiButton pending={pending} onClick={() => research()}>
        Research
      </AiButton>
      {result && (
        <div className="flex flex-col gap-2 pt-1" aria-live="polite">
          {result.from ? (
            <div className="bg-soft rounded-2xl px-3.5 py-3 text-[13px]">
              <p className="font-semibold">{result.from.title}</p>
              <a
                href={result.from.url}
                target="_blank"
                rel="noreferrer"
                className="text-mute inline-flex items-center gap-1 underline"
              >
                {new URL(result.from.url).hostname}
                <ExternalLink aria-hidden className="size-3" />
              </a>
              <p className="text-mute mt-1">
                Filled {Object.keys(result.values).length} fields from this page.
              </p>
            </div>
          ) : (
            <p className="text-mute text-[13px]">{result.unavailable}</p>
          )}
          {result.others.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-mute text-xs font-semibold">
                Not this company? Use another match:
              </p>
              {result.others.map((o) => (
                <button
                  key={o.url}
                  type="button"
                  onClick={() => research(o.url)}
                  className="hover:bg-soft rounded-xl px-3 py-2 text-left text-[13px]"
                >
                  <span className="block font-semibold">{o.title}</span>
                  <span className="text-mute block truncate">{new URL(o.url).hostname}</span>
                </button>
              ))}
            </div>
          )}
          <AppButton type="button" variant="secondary" size="sm" onClick={onDone}>
            Check the form
          </AppButton>
        </div>
      )}
    </div>
  );
}
