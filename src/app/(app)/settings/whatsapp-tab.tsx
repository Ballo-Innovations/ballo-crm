"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, Unplug } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { ErrorState, GhostRows } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { completeWhatsAppSignupAction, disconnectWhatsAppAction } from "@/modules/whatsapp/actions";
import type { WhatsAppView } from "@/modules/whatsapp/types";

type FacebookSdk = {
  init(options: Record<string, unknown>): void;
  login(
    callback: (res: { authResponse?: { code?: string } | null }) => void,
    options: Record<string, unknown>,
  ): void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
  }
}

/** Meta's JavaScript SDK, loaded once, only when someone connects. */
function loadFacebookSdk(): Promise<FacebookSdk> {
  return new Promise((resolve, reject) => {
    if (window.FB) return resolve(window.FB);
    const fail = () => reject(new Error("Couldn't open Meta's sign-in. Check your connection."));
    const done = () => (window.FB ? resolve(window.FB) : fail());
    const existing = document.getElementById("facebook-jssdk");
    if (existing) {
      existing.addEventListener("load", done);
      existing.addEventListener("error", fail);
      return;
    }
    const script = document.createElement("script");
    script.id = "facebook-jssdk";
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.onload = done;
    script.onerror = fail;
    document.body.appendChild(script);
  });
}

type Session = { wabaId?: string; phoneNumberId?: string; businessId?: string };

const META_ORIGINS = new Set(["https://www.facebook.com", "https://web.facebook.com"]);

export function WhatsAppLoading() {
  return (
    <section className="bg-card rounded-card p-4 md:p-[26px]">
      <GhostRows count={3} />
    </section>
  );
}

/**
 * Settings > Messaging > WhatsApp: connect the organisation's own WhatsApp Business number
 * through Meta's Embedded Signup (as in BalloAds). Until then WhatsApp goes from Ballo's shared
 * number. Connected: the number, its health and Disconnect.
 */
export function WhatsAppTab({ view }: { view: WhatsAppView | "error" }) {
  const router = useRouter();
  const fmt = useFormat();
  const [connecting, setConnecting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [disconnecting, startDisconnect] = useTransition();
  const listener = useRef<((e: MessageEvent) => void) | null>(null);

  useEffect(
    () => () => {
      if (listener.current) window.removeEventListener("message", listener.current);
    },
    [],
  );

  if (view === "error")
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load WhatsApp" onRetry={() => router.refresh()} />
      </section>
    );

  async function finish(input: { code: string } & Session) {
    const res = await completeWhatsAppSignupAction(input);
    setConnecting(false);
    if (!res.ok) {
      notify.error(res.error.message);
      return;
    }
    notify.success(
      res.data.displayPhoneNumber
        ? `WhatsApp connected: ${res.data.displayPhoneNumber}`
        : "WhatsApp Business connected",
    );
    if (!res.data.phoneRegistered)
      notify.info("Meta is still registering the number. Messages start from it within minutes.");
    router.refresh();
  }

  async function connect() {
    if (!view || view === "error" || !view.signup) return;
    const signup = view.signup;
    setConnecting(true);
    if (signup.mock) {
      // Mock mode (local and test servers): no Meta popup; a sample number is connected.
      const n = String(Date.now()).slice(-9);
      await finish({ code: "mock", wabaId: `10${n}`, phoneNumberId: `20${n}` });
      return;
    }
    // Meta posts the business account and number picked in the popup as a message event.
    const session: Session = {};
    const onMessage = (e: MessageEvent) => {
      if (!META_ORIGINS.has(e.origin)) return;
      let data: unknown = e.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      const msg = data as { type?: string; data?: Record<string, string> } | null;
      if (msg?.type !== "WA_EMBEDDED_SIGNUP" || !msg.data) return;
      session.wabaId = msg.data.waba_id ?? msg.data.waWabaId ?? session.wabaId;
      session.phoneNumberId =
        msg.data.phone_number_id ?? msg.data.waPhoneNumberId ?? session.phoneNumberId;
      session.businessId = msg.data.business_id ?? msg.data.waBusinessId ?? session.businessId;
    };
    window.addEventListener("message", onMessage);
    listener.current = onMessage;
    const stop = () => {
      window.removeEventListener("message", onMessage);
      listener.current = null;
    };
    try {
      const FB = await loadFacebookSdk();
      FB.init({ appId: signup.appId, cookie: true, xfbml: false, version: signup.graphVersion });
      FB.login(
        (res) => {
          const code = res.authResponse?.code;
          // The session message often lands just after the login callback.
          window.setTimeout(() => {
            stop();
            if (!code || !session.wabaId || !session.phoneNumberId) {
              setConnecting(false);
              if (code) notify.error("Pick a WhatsApp Business account and number in Meta.");
              return;
            }
            void finish({
              code,
              wabaId: session.wabaId,
              phoneNumberId: session.phoneNumberId,
              businessId: session.businessId,
            });
          }, 750);
        },
        {
          config_id: signup.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: { setup: {}, featureType: "", sessionInfoVersion: signup.sessionInfoVersion },
        },
      );
    } catch (err) {
      stop();
      setConnecting(false);
      notify.error(err instanceof Error ? err.message : "Couldn't open Meta's sign-in.");
    }
  }

  function disconnect() {
    startDisconnect(async () => {
      const res = await disconnectWhatsAppAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setConfirming(false);
      notify.success("WhatsApp number disconnected");
      router.refresh();
    });
  }

  const n = view.number;
  const needsReconnect = n && n.health !== "CONNECTED";

  return (
    <section
      aria-labelledby="wa-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="bg-soft grid size-11 shrink-0 place-items-center rounded-full"
          >
            <MessageCircle className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 id="wa-h" className="text-[17px] font-bold">
              WhatsApp Business
            </h2>
            <p className="text-mute text-sm">
              {n ? "Messages go from your own number." : "Messages go from Ballo's shared number."}
            </p>
          </div>
        </div>
        <Pill strong={!!n && !needsReconnect}>
          {!n
            ? "Shared number"
            : n.health === "EXPIRED"
              ? "Reconnect needed"
              : n.health === "EXPIRING"
                ? "Reconnect soon"
                : "Connected"}
        </Pill>
      </div>

      {n ? (
        <>
          <div className="bg-soft rounded-2xl p-4">
            <p className="text-xl font-bold tabular-nums">
              {n.displayPhoneNumber ?? "Number pending"}
            </p>
            {n.verifiedName && <p className="text-mute text-sm">{n.verifiedName}</p>}
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-mute text-xs">Connected</dt>
                <dd>{fmt.date(n.connectedAt)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-mute text-xs">Business account ID</dt>
                <dd className="font-mono text-xs break-all">{n.businessAccountId}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-mute text-xs">Phone number ID</dt>
                <dd className="font-mono text-xs break-all">{n.phoneNumberId}</dd>
              </div>
            </dl>
          </div>
          {needsReconnect && (
            <p role="status" className="border-line rounded-2xl border px-4 py-3 text-sm">
              {n.health === "EXPIRED"
                ? "Meta's access has expired, so WhatsApp is going from Ballo's shared number. Reconnect to send from yours again."
                : `Meta's access ends on ${fmt.date(n.tokenExpiresAt!)}. Reconnect before then to keep sending from your number.`}
            </p>
          )}
          <ul className="text-mute flex list-disc flex-col gap-1 pl-5 text-sm">
            <li>Messages, sequences and replies to customers go from this number.</li>
            <li>Customers&apos; replies and read receipts come back to Messages.</li>
            <li>
              WhatsApp only allows approved templates more than 24 hours after a customer last
              wrote, so those messages still go from Ballo&apos;s shared number.
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            {needsReconnect && view.signup && (
              <AppButton loading={connecting} onClick={() => void connect()}>
                Reconnect
              </AppButton>
            )}
            <AppButton
              variant="tertiary"
              icon={Unplug}
              disabled={connecting}
              onClick={() => setConfirming(true)}
            >
              Disconnect
            </AppButton>
          </div>
        </>
      ) : view.signup ? (
        <>
          <p className="text-sm">
            Connect your own WhatsApp Business number so customers see your business name, and their
            replies come straight back to Messages.
          </p>
          <ol className="flex flex-col gap-2 text-sm">
            {[
              "Sign in with the Facebook account that manages your business.",
              "Pick your WhatsApp Business account and number, or add a new number.",
              "Done: WhatsApp messages go from your number from then on.",
            ].map((step, i) => (
              <li key={step} className="flex items-start gap-3">
                <span
                  aria-hidden
                  className="border-line grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold"
                >
                  {i + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
          {view.leadCaptureOnly > 0 && (
            <p className="text-mute text-sm">
              The WhatsApp account connected under Lead sources brings in leads but can&apos;t send.
              Connect it here and pick its number to send from it too.
            </p>
          )}
          <div>
            <AppButton loading={connecting} onClick={() => void connect()}>
              {connecting ? "Waiting for Meta…" : "Connect WhatsApp Business"}
            </AppButton>
          </div>
          {view.signup.mock && (
            <p className="text-mute text-xs">
              Test server: connecting adds a sample number without opening Meta.
            </p>
          )}
        </>
      ) : (
        <p className="border-line rounded-2xl border px-4 py-3 text-sm">
          Connecting your own number isn&apos;t switched on for this workspace yet. WhatsApp
          messages keep going from Ballo&apos;s shared number. Ask your Ballo contact to switch it
          on.
        </p>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Disconnect your WhatsApp number?"
        description="WhatsApp messages will go from Ballo's shared number, and replies to your number stop coming into Messages."
        actionLabel="Disconnect"
        busyLabel="Disconnecting…"
        destructive
        icon={Unplug}
        busy={disconnecting}
        onConfirm={disconnect}
      />
    </section>
  );
}
