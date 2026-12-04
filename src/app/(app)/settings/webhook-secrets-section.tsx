"use client";

import { useState, useTransition } from "react";
import { Copy, KeyRound, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { generateWebhookSecretAction } from "@/modules/integrations/actions";
import {
  ROTATION_OVERLAP_HOURS,
  WEBHOOK_HINT,
  type WebhookSecretView,
  type WebhookSecretsTab,
} from "@/modules/integrations/webhook-secrets/types";

const SOURCE_LABEL: Record<WebhookSecretView["source"], string> = {
  own: "Own secret",
  environment: "Shared server secret",
  none: "Not set up",
};

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text);
  notify.success(`${what} copied`);
}

/** While the page reads the secrets (the rest of the Integrations tab is already showing). */
export function WebhookSecretsLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading webhook secrets" />
      <div className="w-full">
        <GhostRows count={2} />
      </div>
    </section>
  );
}

/**
 * Settings, Integrations (E12-19): the organisation's own secret for each inbound webhook. A
 * secret is shown once, when made; rotating keeps the old one working for a while unless the
 * admin ends it at once (a leaked secret).
 */
export function WebhookSecretsSection({ data }: { data: WebhookSecretsTab | "error" }) {
  const router = useRouter();
  const fmt = useFormat();
  const [fresh, setFresh] = useState<{ label: string; secret: string } | null>(null);
  const [making, setMaking] = useState<WebhookSecretView | null>(null);
  const [keepPrevious, setKeepPrevious] = useState(true);
  const [busy, start] = useTransition();

  if (data === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the webhook secrets" onRetry={() => router.refresh()} />
      </section>
    );
  }

  const rotating = making?.source === "own";

  return (
    <section
      aria-labelledby="int-secrets-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="int-secrets-h" className="text-[17px] font-bold">
          Webhook secrets
        </h2>
        <p className="text-mute max-w-[620px] text-sm">
          Senders sign each call with your organisation&apos;s secret, as{" "}
          <code className="text-ink">sha256=&lt;HMAC-SHA256 of the body&gt;</code> in the header
          shown. Once you make your own secret, calls signed with anything else are refused.
        </p>
        {!data.canGenerate && (
          <p className="text-mute mt-2 text-sm">
            Own secrets aren&apos;t available on this server yet: the platform team needs to set{" "}
            <code className="text-ink">WEBHOOK_ENCRYPTION_KEY</code>.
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
              data-testid="new-webhook-secret"
              className="bg-soft min-w-0 flex-1 truncate rounded-full px-4 py-2.5 text-sm"
            >
              {fresh.secret}
            </code>
            <AppButton variant="secondary" icon={Copy} onClick={() => copy(fresh.secret, "Secret")}>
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

      <ul aria-label="Webhooks" className="flex flex-col gap-1.5">
        {data.webhooks.map((w) => (
          <li
            key={w.kind}
            data-testid="webhook-secret-row"
            data-kind={w.kind}
            className="bg-soft flex min-w-0 flex-col gap-2 rounded-2xl px-4 py-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {/* A minimum width, so on a phone the pill and button wrap below the name. */}
              <div className="flex min-w-[12rem] flex-1 items-start gap-3">
                <KeyRound aria-hidden className="text-mute mt-0.5 size-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-semibold">{w.label}</p>
                  <p className="text-mute text-xs">{WEBHOOK_HINT[w.kind]}</p>
                </div>
              </div>
              <Pill strong={w.source === "own"}>{SOURCE_LABEL[w.source]}</Pill>
              <AppButton
                variant={w.source === "own" ? "secondary" : "primary"}
                size="sm"
                icon={w.source === "own" ? RefreshCw : undefined}
                disabled={!data.canGenerate}
                onClick={() => {
                  setKeepPrevious(true);
                  setMaking(w);
                }}
              >
                {w.source === "own" ? "Rotate secret" : "Make secret"}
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
              Header <code className="text-ink">{w.header}</code> ·{" "}
              {w.source === "own" && w.rotatedAt
                ? `made ${fmt.dateTime(w.rotatedAt)}`
                : w.source === "environment"
                  ? "verified with the server's shared secret until you make your own"
                  : "every call is refused until you make a secret"}
            </p>
            {w.previousValidUntil && (
              <p className="text-xs">
                The previous secret still works until {fmt.dateTime(w.previousValidUntil)}.
              </p>
            )}
            {!w.readable && (
              <p className="text-danger text-xs">
                This secret can&apos;t be read with the server&apos;s current key, so calls are
                refused. Rotate it and give the sender the new one.
              </p>
            )}
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={!!making}
        onOpenChange={(o) => !o && setMaking(null)}
        icon={KeyRound}
        title={rotating ? `Rotate the ${making?.label} secret?` : `Make a ${making?.label} secret?`}
        description={
          rotating
            ? "You get a new secret to give the sender."
            : making?.source === "environment"
              ? "From now on only this secret verifies calls for your organisation; the shared server secret stops working at once. Give it to the sender straight away."
              : "Give it to the sender: calls signed with it are accepted from now on."
        }
        actionLabel={rotating ? "Rotate" : "Make secret"}
        busyLabel={rotating ? "Rotating" : "Making"}
        busy={busy}
        onConfirm={() =>
          start(async () => {
            if (!making) return;
            const res = await generateWebhookSecretAction({
              kind: making.kind,
              keepPrevious: rotating ? keepPrevious : true,
            });
            if (res.ok) {
              setFresh({ label: making.label, secret: res.data.secret });
              notify.success(rotating ? "Secret rotated" : "Secret made");
              router.refresh();
            } else {
              notify.error(res.error.message);
            }
            setMaking(null);
          })
        }
      >
        {rotating && (
          <label className="mt-4 flex items-start gap-3 text-sm">
            <span className="pt-0.5">
              <KitCheckbox checked={keepPrevious} onChange={() => setKeepPrevious((v) => !v)} />
            </span>
            <span>
              Keep the old secret working for {ROTATION_OVERLAP_HOURS} hours
              <span className="text-mute block text-xs">
                Untick if it leaked: the old secret then stops at once.
              </span>
            </span>
          </label>
        )}
      </ConfirmDialog>
    </section>
  );
}
