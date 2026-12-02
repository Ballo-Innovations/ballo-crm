"use client";

import { useState, useTransition } from "react";
import { Download, Eraser } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/page-states";
import { eraseAccountAction, exportAccountAction } from "@/modules/cims/actions";
import { RETENTION_DAYS } from "@/modules/cims/types";

import { ConsentToggle } from "../accounts/consent-toggle";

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
export function PrivacyTab({ accounts }: { accounts: PrivacyAccount[] }) {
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
                  <AppButton variant="destructive" icon={Eraser} onClick={() => setErasing(true)}>
                    Erase personal data
                  </AppButton>
                </div>
                <p className="text-mute text-xs">
                  Export holds the account with its {account._count.contacts}{" "}
                  {account._count.contacts === 1 ? "contact" : "contacts"}, deals and contracts.
                  Erase replaces each contact&apos;s name with &quot;Erased&quot; and removes email,
                  phone and title; deals, contracts and the signed record stay.
                </p>
              </>
            )}
          </>
        )}
      </section>

      <section
        aria-labelledby="dp-policy"
        className="bg-card rounded-card flex flex-col gap-2 p-4 text-sm md:p-[26px]"
      >
        <h2 id="dp-policy" className="text-lg font-semibold">
          Data protection policy
        </h2>
        <p>
          BalloCRM is aligned with the Zambia Data Protection Act 2021. It holds the business
          contact details Infratel needs to serve its customers, and nothing more.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Marketing email and SMS go only to accounts with marketing consent switched on.</li>
          <li>
            Personal data is kept for {RETENTION_DAYS.toLocaleString("en-US")} days (seven years)
            after an account closes, then erased.
          </li>
          <li>
            On request, an administrator exports an account&apos;s data as JSON, or erases its
            contacts.
          </li>
          <li>
            Every export and erase is recorded in the audit log, without the personal data itself.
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
        description="Every contact's name, email, phone and title is removed for good. This can't be undone."
        actionLabel="Erase"
        busyLabel="Erasing"
        busy={busy}
        actionDisabled={!account || typed.trim() !== account.name}
        onConfirm={() => {
          if (!account || typed.trim() !== account.name) return;
          start(async () => {
            const res = await eraseAccountAction(account.id);
            if (res.ok) notify.success(`${res.data.contactsErased} contacts erased`);
            else notify.error(res.error.message);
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
