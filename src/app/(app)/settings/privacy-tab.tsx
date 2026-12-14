"use client";

import { useState, useTransition } from "react";
import { Download, Eraser, FileDown } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/page-states";
import {
  eraseAccountAction,
  erasePersonAction,
  exportAccountAction,
  exportPersonAction,
} from "@/modules/cims/actions";
import { RETENTION_DAYS } from "@/modules/cims/types";
import type { DataRequestRow } from "@/modules/privacy/types";

import { ConsentToggle } from "../accounts/consent-toggle";

import { DataRequestsCard } from "./data-requests-card";
import { RecordingSection, type RecordingSettings } from "./recording-section";

type PrivacyAccount = {
  id: string;
  name: string;
  consentMarketing: boolean;
  _count: { contacts: number };
};

/**
 * Settings, Data protection (E8-05): per account, marketing consent, a JSON export (TC-71) and
 * erase (TC-72); then the policy. Aligned with the Zambia Data Protection Act 2021.
 */
export function PrivacyTab({
  accounts,
  requests,
  recording,
}: {
  accounts: PrivacyAccount[];
  /** E21-22: the log of requests people have made. */
  requests: DataRequestRow[] | "error";
  /** E16-05: whether recordings are kept, and for how long. */
  recording: RecordingSettings | "error";
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [erasing, setErasing] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, start] = useTransition();
  const account = accounts.find((a) => a.id === accountId) ?? null;

  function download() {
    if (!account) return;
    start(async () => {
      const res = await exportAccountAction(account.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${account.name.replace(/[^\w-]+/g, "-").toLowerCase()}-export.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Export downloaded");
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <DataRequestsCard requests={requests} accounts={accounts} />
      <section
        aria-labelledby="dp-account"
        className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
      >
        <h2 id="dp-account" className="text-lg font-semibold">
          An account&apos;s data
        </h2>
        {accounts.length === 0 ? (
          <EmptyState
            title="No accounts yet"
            text="Accounts appear here once they exist."
            actions={null}
          />
        ) : (
          <>
            <label className="flex max-w-[420px] flex-col gap-1.5">
              <span className="text-[13px] font-semibold">Account</span>
              <select
                aria-label="Account"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                  setTyped("");
                }}
                className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            {account && (
              <>
                <ConsentToggle
                  key={account.id}
                  accountId={account.id}
                  value={account.consentMarketing}
                  canEdit
                />
                <div className="flex flex-wrap gap-2">
                  <AppButton
                    variant="secondary"
                    icon={Download}
                    onClick={download}
                    loading={busy && !erasing}
                  >
                    Export as JSON
                  </AppButton>
                  <a
                    href={`/settings/data-export/${account.id}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="border-ink hover:bg-soft inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] px-5 text-sm font-semibold"
                  >
                    <FileDown aria-hidden className="size-4" />
                    Export as PDF
                  </a>
                  <AppButton variant="destructive" icon={Eraser} onClick={() => setErasing(true)}>
                    Erase personal data
                  </AppButton>
                </div>
                <p className="text-mute text-xs">
                  Export holds the account with its {account._count.contacts}{" "}
                  {account._count.contacts === 1 ? "contact" : "contacts"}, deals, contracts,
                  invoices and payments. Erase replaces each contact&apos;s name with
                  &quot;Erased&quot; and removes email, phone and title, and deletes the files on
                  the account and its deals, its call and meeting recordings, transcripts and
                  summaries, and its mobile money numbers; deals, contracts, invoices, payments and
                  the signed record stay.
                </p>
              </>
            )}
          </>
        )}
      </section>

      <PersonSection />

      <RecordingSection settings={recording} />

      <section
        aria-labelledby="dp-policy"
        className="bg-card rounded-card flex flex-col gap-2 p-4 text-sm md:p-[26px]"
      >
        <h2 id="dp-policy" className="text-lg font-semibold">
          Data protection policy
        </h2>
        <p>
          BalloCRM is aligned with the Zambia Data Protection Act 2021. It holds the business
          contact details your organisation needs to serve the people it works with, and nothing
          more.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Marketing email and SMS go only to accounts with marketing consent switched on.</li>
          <li>
            Personal data is kept for {RETENTION_DAYS.toLocaleString("en-US")} days (seven years)
            after an account closes, then erased.
          </li>
          <li>
            On request, an administrator exports an account&apos;s data as JSON or PDF, or erases
            its contacts.
          </li>
          <li>
            Every export and erase is recorded in the audit log, without the personal data itself.
          </li>
        </ul>
        <h3 className="mt-3 font-semibold">What is recorded from calls and meetings</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Recording is off unless an administrator turns it on above. A recording is kept only
            when the person keeping it confirms the other person was told.
          </li>
          <li>
            Kept with a call or meeting: the recording (when there is one), the transcript or the
            notes pasted in, and a summary with next steps, objections and the people named. Each
            summary line shows the words it came from.
          </li>
          <li>
            A recording is played only to people who can open the account it is on. It is removed at
            the end of the period set above; the transcript and summary stay on the timeline.
          </li>
          <li>
            Erasing an account removes its recordings, transcripts and summaries with the rest.
          </li>
        </ul>
        <h3 className="mt-3 font-semibold">What the lead engine collects</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Company facts first: name, sector, size, town and website, from public business
            listings, tenders, registries, news and the company&apos;s own pages (robots.txt is
            obeyed; never social media scraping or follower lists).
          </li>
          <li>
            Personal data only when the person contacted us (a form, message, email or call), or
            when it is a business contact printed on the company&apos;s own public pages. No guessed
            emails.
          </li>
          <li>
            For each lead: the lawful basis for holding it (asked us, public business listing or
            existing customer), where each personal field came from and when, the evidence (a link
            and a short quote), and the messages exchanged.
          </li>
          <li>
            A do-not-contact list: anyone on it gets no lead and no message. Replying STOP (or its
            Bemba or Nyanja form) adds a person at once, with one confirmation.
          </li>
          <li>
            Rejected leads, their messages, raw intake payloads and fetched page text are deleted
            after 90 days by default (Settings, Do not contact sets the periods).
          </li>
          <li>
            Export includes an account&apos;s leads, evidence and messages; erase reaches suggested
            and rejected leads, messages, quotes naming the person and decision-maker suggestions.
          </li>
        </ul>
      </section>

      <ConfirmDialog
        open={erasing}
        onOpenChange={(o) => {
          setErasing(o);
          if (!o) setTyped("");
        }}
        destructive
        icon={Eraser}
        title={`Erase personal data at ${account?.name ?? "this account"}?`}
        description="Every contact's name, email, phone and title, and every file on the account and its deals, is removed for good. This can't be undone."
        actionLabel="Erase"
        busyLabel="Erasing"
        busy={busy}
        actionDisabled={!account || typed.trim() !== account.name}
        onConfirm={() => {
          if (!account || typed.trim() !== account.name) return;
          start(async () => {
            const res = await eraseAccountAction(account.id);
            if (res.ok) {
              const { contactsErased, filesDeleted } = res.data;
              notify.success(
                `${contactsErased} contacts erased${filesDeleted ? `, ${filesDeleted} files deleted` : ""}`,
              );
            } else notify.error(res.error.message);
            setErasing(false);
            setTyped("");
          });
        }}
      >
        <label className="mt-4 flex flex-col gap-1.5 text-[13px] font-medium">
          Type the account name to confirm
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={account?.name}
            className="bg-soft border-line focus:border-ink rounded-full border px-4 py-2.5 text-sm font-normal outline-none"
          />
        </label>
      </ConfirmDialog>
    </div>
  );
}

/**
 * E13-46: one person the lead engine holds but who may not be a contact (a suggested or rejected
 * lead): export their lead data, or erase it.
 */
function PersonSection() {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  const filled = !!(email.trim() || phone.trim());
  const input = { email: email.trim() || undefined, phone: phone.trim() || undefined };

  function download() {
    start(async () => {
      const res = await exportPersonAction(input);
      if (!res.ok) {
        notify.error(res.error.fields?.phone ?? res.error.message);
        return;
      }
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "person-lead-data-export.json";
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Export downloaded");
    });
  }

  return (
    <section
      aria-labelledby="dp-person"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <h2 id="dp-person" className="text-lg font-semibold">
        A person&apos;s lead data
      </h2>
      <p className="text-mute text-sm">
        For someone the lead engine holds who is not a contact yet. Enter their email or phone.
      </p>
      <div className="grid max-w-[640px] grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">Email</span>
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">Phone</span>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
            className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <AppButton
          variant="secondary"
          icon={Download}
          onClick={download}
          disabled={!filled}
          loading={busy && !confirming}
        >
          Export their lead data
        </AppButton>
        <AppButton
          variant="destructive"
          icon={Eraser}
          onClick={() => setConfirming(true)}
          disabled={!filled}
        >
          Erase their lead data
        </AppButton>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        destructive
        icon={Eraser}
        title="Erase this person's lead data?"
        description="Their suggested and rejected leads are deleted; other leads lose their name, email, phone, messages and quotes that name them. This can't be undone."
        actionLabel="Erase"
        busyLabel="Erasing"
        busy={busy}
        onConfirm={() => {
          start(async () => {
            const res = await erasePersonAction(input);
            if (res.ok) {
              notify.success(
                `${res.data.leadsDeleted} leads deleted, ${res.data.leadsErased} erased`,
              );
              setEmail("");
              setPhone("");
            } else notify.error(res.error.fields?.phone ?? res.error.message);
            setConfirming(false);
          });
        }}
      />
    </section>
  );
}
