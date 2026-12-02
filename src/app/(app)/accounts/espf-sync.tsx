"use client";

import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { syncAccountToEspfAction } from "@/modules/integrations/actions";
import type { EspfSyncResult } from "@/modules/integrations/types";

const STATUS_LABEL: Record<EspfSyncResult["status"], string> = {
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  UNKNOWN: "Status unknown",
};

/**
 * [Sync to eSPF] (E9-07): sends the account and its active services to eSPF through the adapter
 * (assumed contract, docs/02-architecture/04-integrations-adapters.md). Managers and admins.
 */
export function EspfSync({ accountId }: { accountId: string }) {
  const [result, setResult] = useState<EspfSyncResult | null>(null);
  const [busy, start] = useTransition();

  function sync() {
    start(async () => {
      const res = await syncAccountToEspfAction(accountId);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setResult(res.data);
      notify.success(`Synced to eSPF as ${res.data.espfId}`);
    });
  }

  return (
    <div className="bg-soft flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
      <span className="min-w-0">
        <span className="block font-medium">eSPF</span>
        <span className="text-mute block text-xs" aria-live="polite">
          {result
            ? `${result.espfId} · ${STATUS_LABEL[result.status]}`
            : "Send this account and its services to eSPF."}
        </span>
      </span>
      <AppButton variant="secondary" size="sm" icon={RefreshCw} loading={busy} onClick={sync}>
        {busy ? "Syncing…" : "Sync to eSPF"}
      </AppButton>
    </div>
  );
}
