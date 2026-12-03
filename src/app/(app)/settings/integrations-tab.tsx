"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { formatDateTime, formatRelative } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { integrationLogAction, testAdapterAction } from "@/modules/integrations/actions";
import type { IntegrationLogView } from "@/modules/integrations/service";
import {
  ADAPTER_LABEL,
  ADAPTER_NAMES,
  LOG_POLL_MS,
  LOG_TAB_LIMIT,
  type AdapterName,
} from "@/modules/integrations/types";
import type { WebhookSecretsTab } from "@/modules/integrations/webhook-secrets/types";

import { WebhookSecretsSection } from "./webhook-secrets-section";

type LogState = IntegrationLogView[] | "loading" | "error";

/**
 * Settings, Integrations (E9-04): the last 20 IntegrationLog rows, refreshed by polling, and a
 * test button per adapter. Failed calls carry a red "Failed" badge and icon, never colour alone.
 * Above them, the organisation's webhook secrets (E12-19).
 */
export function IntegrationsTab({ webhooks }: { webhooks: WebhookSecretsTab | "error" }) {
  const [rows, setRows] = useState<LogState>("loading");
  const [testing, setTesting] = useState<AdapterName | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await integrationLogAction();
      // A failed poll keeps the rows already on screen; only the first load shows the error.
      setRows((current) => (res.ok ? res.data : Array.isArray(current) ? current : "error"));
    } catch {
      setRows((current) => (Array.isArray(current) ? current : "error"));
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, LOG_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  async function test(adapter: AdapterName) {
    setTesting(adapter);
    const res = await testAdapterAction(adapter);
    setTesting(null);
    if (!res.ok) {
      notify.error(res.error.message);
      return;
    }
    if (res.data.ok) notify.success(`${ADAPTER_LABEL[adapter]} test sent`);
    else notify.error(`${ADAPTER_LABEL[adapter]} test failed: ${res.data.error}`);
    setFresh(res.data.logId);
    await load();
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WebhookSecretsSection data={webhooks} />
      <section
        aria-labelledby="int-test-h"
        className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="int-test-h" className="text-[17px] font-bold">
            Test an integration
          </h2>
          <p className="text-mute text-sm">
            Sends a harmless sample call. It shows in the log below within a few seconds.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {ADAPTER_NAMES.map((name) => (
            <AppButton
              key={name}
              variant="tertiary"
              size="sm"
              loading={testing === name}
              disabled={testing !== null}
              onClick={() => void test(name)}
            >
              Test {ADAPTER_LABEL[name]}
            </AppButton>
          ))}
        </div>
      </section>

      <section
        aria-labelledby="int-log-h"
        className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="int-log-h" className="text-[17px] font-bold">
            Integration log
          </h2>
          <p className="text-mute flex items-center gap-1.5 text-xs">
            <span aria-hidden className="bg-signal size-2 animate-pulse rounded-full" />
            Live · last {LOG_TAB_LIMIT} calls
          </p>
        </div>
        {rows === "loading" ? (
          <GhostRows count={5} />
        ) : rows === "error" ? (
          <ErrorState
            title="Couldn't load the integration log"
            text="Try again in a moment."
            onRetry={() => {
              setRows("loading");
              void load();
            }}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No integration calls yet"
            text="Calls to SMS, telephony, ERP, eSPF and email show here as they happen. Run a test above to see one."
            actions={null}
          />
        ) : (
          <ul aria-label="Integration log" className="flex flex-col gap-1.5">
            {rows.map((r) => (
              <LogRow key={r.id} row={r} fresh={r.id === fresh} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function LogRow({ row, fresh }: { row: IntegrationLogView; fresh: boolean }) {
  const Icon = row.failed ? CircleAlert : CircleCheck;
  return (
    <li
      data-testid="integration-log-row"
      data-status={row.failed ? "failed" : "ok"}
      className={cn(
        "flex items-start gap-3 rounded-2xl border p-3 transition-colors",
        row.failed ? "border-danger/40 bg-danger/5" : "bg-soft border-transparent",
        fresh && "ring-ink ring-2",
      )}
    >
      <Icon
        aria-hidden
        className={cn("mt-0.5 size-4 shrink-0", row.failed ? "text-danger" : "text-mute")}
      />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="font-semibold">{row.adapter}</span>
          <span className="text-mute text-xs">
            {row.direction === "IN" ? "In" : "Out"} · {row.op}
          </span>
          {row.failed && (
            <span className="bg-danger rounded-full px-2 py-px text-[11px] font-semibold text-white">
              Failed
            </span>
          )}
        </p>
        <p className={cn("mt-1 text-[13px] break-words", row.failed ? "text-danger" : "text-mute")}>
          {row.detail}
        </p>
        {row.ref && (
          <p className="mt-1 font-mono text-xs break-all" title="Id returned by the other system">
            {row.ref}
          </p>
        )}
      </div>
      <time
        dateTime={new Date(row.at).toISOString()}
        title={formatDateTime(row.at)}
        className="text-mute shrink-0 text-xs"
      >
        {formatRelative(row.at)}
      </time>
    </li>
  );
}
