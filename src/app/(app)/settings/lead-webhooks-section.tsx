"use client";

import { useEffect, useState, useTransition } from "react";
import { Copy, KeyRound, Link2, Send, Unplug, Webhook } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { formatDateTime } from "@/lib/dates";
import {
  disconnectChannelAction,
  generateLeadSourceSecretAction,
  sendTestLeadWebhookAction,
} from "@/modules/leadgen/webhooks/actions";
import type {
  ChannelConnectionView,
  LeadWebhookState,
  LeadWebhooksTab,
  LeadWebhookView,
} from "@/modules/leadgen/webhooks/types";

const STATE_LABEL: Record<LeadWebhookState, string> = {
  READY: "Ready",
  NOT_SET_UP: "Not set up",
  NOT_CONNECTED: "No account connected",
  NOT_BUILT: "Coming soon",
};

const STATE_HINT: Record<LeadWebhookState, string> = {
  READY: "Calls are verified and their leads come in.",
  NOT_SET_UP: "Every call is refused (503) until it is set up.",
  NOT_CONNECTED: "Calls are refused until an account is connected below.",
  NOT_BUILT: "Calls are verified and logged; leads start once this source ships.",
};

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text);
  notify.success(`${what} copied`);
}

/** While the page reads the lead webhooks (the rest of the tab is already showing). */
export function LeadWebhooksLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading lead webhooks" />
      <div className="w-full">
        <GhostRows count={3} />
      </div>
    </section>
  );
}

/**
 * Settings, Integrations (E13-05): every lead source that receives webhooks, with its address,
 * how calls are signed, whether it is set up and a "Send test webhook" button; below, the
 * channel accounts the organisation has connected (Meta, LinkedIn, TikTok).
 */
export function LeadWebhooksSection({ data }: { data: LeadWebhooksTab | "error" }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [fresh, setFresh] = useState<{ label: string; secret: string } | null>(null);
  const [making, setMaking] = useState<LeadWebhookView | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [dropping, setDropping] = useState<ChannelConnectionView | null>(null);
  const [busy, start] = useTransition();

  // Coming back from a provider's consent screen: say what happened once, then tidy the address.
  const connected = params.get("channelConnected");
  const failed = params.get("channelError");
  useEffect(() => {
    if (!connected && !failed) return;
    if (connected) notify.success(`${connected} account${connected === "1" ? "" : "s"} connected`);
    if (failed) notify.error(failed);
    const next = new URLSearchParams(params.toString());
    next.delete("channelConnected");
    next.delete("channelError");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [connected, failed, params, pathname, router]);

  if (data === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the lead webhooks" onRetry={() => router.refresh()} />
      </section>
    );
  }

  async function test(w: LeadWebhookView) {
    setTesting(w.key);
    const res = await sendTestLeadWebhookAction({ key: w.key });
    setTesting(null);
    if (!res.ok) notify.error(res.error.message);
    else if (res.data.accepted) notify.success(`${w.label}: ${res.data.message}`);
    else notify.error(`${w.label}: ${res.data.message}`);
    router.refresh();
  }

  return (
    <>
      <section
        aria-labelledby="lead-hooks-h"
        className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="lead-hooks-h" className="text-[17px] font-bold">
            Lead webhooks
          </h2>
          <p className="text-mute max-w-[620px] text-sm">
            Where lead sources send new enquiries. Each call is checked against its signature before
            anything is stored; the result shows in the integration log below.
          </p>
          {!data.canStoreSecrets && (
            <p className="text-mute mt-2 text-sm">
              Secrets can&apos;t be stored on this server yet: the platform team needs to set{" "}
              <code className="text-ink">LEADGEN_ENCRYPTION_KEY</code>.
            </p>
          )}
        </div>

        {fresh && (
          <div
            role="status"
            className="border-ink flex flex-col gap-2 rounded-[22px] border-[1.5px] p-4"
          >
            <p className="text-sm font-semibold">
              Copy the secret for {fresh.label} now. It won&apos;t be shown again.
            </p>
            <div className="flex min-w-0 items-center gap-2">
              <code
                data-testid="new-lead-secret"
                className="bg-soft min-w-0 flex-1 truncate rounded-full px-4 py-2.5 text-sm"
              >
                {fresh.secret}
              </code>
              <AppButton
                variant="secondary"
                icon={Copy}
                onClick={() => copy(fresh.secret, "Secret")}
              >
                Copy
              </AppButton>
            </div>
            <button
              type="button"
              className="text-mute self-start text-xs underline"
              onClick={() => setFresh(null)}
            >
              I&apos;ve stored it
            </button>
          </div>
        )}

        <ul aria-label="Lead webhooks" className="flex flex-col gap-1.5">
          {data.webhooks.map((w) => (
            <li
              key={w.key}
              data-testid="lead-webhook-row"
              data-key={w.key}
              data-state={w.state}
              className="bg-soft flex min-w-0 flex-col gap-2 rounded-2xl px-4 py-3 text-sm"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex min-w-[12rem] flex-1 items-start gap-3">
                  <Webhook aria-hidden className="text-mute mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-semibold">{w.label}</p>
                    <p className="text-mute text-xs">{STATE_HINT[w.state]}</p>
                  </div>
                </div>
                <Pill strong={w.state === "READY"}>{STATE_LABEL[w.state]}</Pill>
                {w.ownSecret && (
                  <AppButton
                    variant={w.hasSecret && !w.unreadable ? "tertiary" : "primary"}
                    size="sm"
                    icon={KeyRound}
                    disabled={!data.canStoreSecrets}
                    onClick={() => setMaking(w)}
                  >
                    {w.hasSecret ? "Replace secret" : "Make secret"}
                  </AppButton>
                )}
                <AppButton
                  variant="secondary"
                  size="sm"
                  icon={Send}
                  loading={testing === w.key}
                  disabled={
                    testing !== null || w.state === "NOT_SET_UP" || w.state === "NOT_CONNECTED"
                  }
                  title={
                    w.state === "NOT_SET_UP" || w.state === "NOT_CONNECTED"
                      ? "Set this source up first"
                      : undefined
                  }
                  onClick={() => void test(w)}
                >
                  Send test webhook
                </AppButton>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <code className="bg-card min-w-0 flex-1 truncate rounded-full px-3 py-1.5 text-xs">
                  {w.url}
                </code>
                <button
                  type="button"
                  aria-label={`Copy the ${w.label} address`}
                  className="hover:bg-line grid size-8 shrink-0 place-items-center rounded-full"
                  onClick={() => copy(w.url, "Address")}
                >
                  <Copy aria-hidden className="size-4" />
                </button>
              </div>
              <p className="text-mute text-xs">
                Signed with {w.ownSecret ? "your secret" : "the platform app's secret"}:{" "}
                <code className="text-ink">{w.signing}</code>
              </p>
              {w.unreadable && (
                <p className="text-danger text-xs">
                  This secret can&apos;t be read with the server&apos;s current key, so calls are
                  refused. Replace it and give the sender the new one.
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="channels-h"
        className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="channels-h" className="text-[17px] font-bold">
            Connected channels
          </h2>
          <p className="text-mute max-w-[620px] text-sm">
            Connect your own pages and ad accounts. Their messages, comments and lead forms then
            come to your organisation only. Disconnecting revokes our access and stops their
            sources.
          </p>
        </div>
        <ul aria-label="Channel providers" className="flex flex-col gap-1.5">
          {data.channels.map((c) => (
            <li
              key={c.provider}
              data-testid="channel-provider-row"
              data-provider={c.provider}
              className="bg-soft flex min-w-0 flex-col gap-2 rounded-2xl px-4 py-3 text-sm"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex min-w-[12rem] flex-1 items-start gap-3">
                  <Link2 aria-hidden className="text-mute mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-semibold">{c.label}</p>
                    <p className="text-mute text-xs">
                      {c.available
                        ? c.connections.length
                          ? `${c.connections.length} account${c.connections.length === 1 ? "" : "s"} connected`
                          : "Nothing connected yet"
                        : "Not available on this server yet"}
                    </p>
                  </div>
                </div>
                <AppButton
                  variant={c.connections.length ? "tertiary" : "primary"}
                  size="sm"
                  disabled={!c.available}
                  onClick={() => window.location.assign(`/channels/${c.provider}/connect`)}
                >
                  {c.connections.length ? "Connect more" : "Connect"}
                </AppButton>
              </div>
              {c.connections.length > 0 && (
                <ul aria-label={`${c.label} accounts`} className="flex flex-col gap-1">
                  {c.connections.map((a) => (
                    <li
                      key={a.id}
                      data-testid="channel-connection-row"
                      className="bg-card flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{a.label ?? a.externalAccountId}</span>{" "}
                        <span className="text-mute text-xs">
                          {a.provider.toLowerCase()} · {a.externalAccountId}
                        </span>
                      </span>
                      <Pill strong={a.status === "CONNECTED"}>
                        {a.status === "CONNECTED" ? "Connected" : "Needs reconnecting"}
                      </Pill>
                      {a.tokenExpiresAt && (
                        <span className="text-mute text-xs">
                          until {formatDateTime(a.tokenExpiresAt)}
                        </span>
                      )}
                      <AppButton
                        variant="ghost"
                        size="sm"
                        icon={Unplug}
                        onClick={() => setDropping(a)}
                      >
                        Disconnect
                      </AppButton>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </section>

      <ConfirmDialog
        open={!!making}
        onOpenChange={(o) => !o && setMaking(null)}
        icon={KeyRound}
        title={
          making?.hasSecret
            ? `Replace the ${making?.label} secret?`
            : `Make a ${making?.label} secret?`
        }
        description={
          making?.hasSecret
            ? "The old secret stops working at once. Give the sender the new one straight away."
            : "Give it to the sender: calls signed with it are accepted from now on."
        }
        actionLabel={making?.hasSecret ? "Replace" : "Make secret"}
        busyLabel={making?.hasSecret ? "Replacing" : "Making"}
        busy={busy}
        onConfirm={() =>
          start(async () => {
            if (!making) return;
            const res = await generateLeadSourceSecretAction({ key: making.key });
            if (res.ok) {
              setFresh({ label: making.label, secret: res.data.secret });
              notify.success("Secret made");
              router.refresh();
            } else {
              notify.error(res.error.message);
            }
            setMaking(null);
          })
        }
      />

      <ConfirmDialog
        open={!!dropping}
        onOpenChange={(o) => !o && setDropping(null)}
        destructive
        icon={Unplug}
        title={`Disconnect ${dropping?.label ?? dropping?.externalAccountId ?? "this account"}?`}
        description="We revoke our access with the provider, delete the stored token and stop the sources that read it. Its messages stop arriving."
        actionLabel="Disconnect"
        busyLabel="Disconnecting"
        busy={busy}
        onConfirm={() =>
          start(async () => {
            if (!dropping) return;
            const res = await disconnectChannelAction({ id: dropping.id });
            if (res.ok) {
              notify.success("Disconnected");
              router.refresh();
            } else {
              notify.error(res.error.message);
            }
            setDropping(null);
          })
        }
      />
    </>
  );
}
