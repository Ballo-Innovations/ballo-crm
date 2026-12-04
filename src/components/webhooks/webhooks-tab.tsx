"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Plus, Send, Trash2, Webhook } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import {
  createWebhookEndpointAction,
  deleteWebhookEndpointAction,
  resendWebhookDeliveryAction,
  sendTestWebhookAction,
  updateWebhookEndpointAction,
} from "@/modules/webhooks/actions";
import {
  EVENT_LABEL,
  WEBHOOK_EVENTS,
  type DeliveryRow,
  type EndpointRow,
  type WebhooksView,
} from "@/modules/webhooks/types";

const STATUS_LABEL: Record<DeliveryRow["status"], string> = {
  PENDING: "Sending",
  SUCCEEDED: "Delivered",
  FAILED: "Failed",
};

/**
 * Settings, Webhooks (E18-05): endpoints that receive record events, each with a secret shown
 * once, a test event and a delivery log with Resend. While anything is still sending, the tab
 * refreshes itself every few seconds.
 */
export function WebhooksTab({ view }: { view: WebhooksView | "error" }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<{ url: string; secret: string } | null>(null);

  const sending =
    view !== "error" &&
    view.allowed &&
    view.endpoints.some((e) =>
      e.deliveries.some((d) => d.status === "PENDING" && d.attempts === 0),
    );
  useEffect(() => {
    if (!sending) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [sending, router]);

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the webhooks" onRetry={() => router.refresh()} />
      </section>
    );
  }
  if (!view.allowed) {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]" data-webhooks-locked>
        <EmptyState
          title="Webhooks are part of the Growth plan"
          text="Send leads, deals, quotes and contracts to your own systems the moment they change."
          actions={
            <Link href="/pricing" className="text-sm font-semibold underline">
              See the plans
            </Link>
          }
        />
      </section>
    );
  }

  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute max-w-[560px] text-sm">
          We POST each event as JSON to your https address, signed with your secret in{" "}
          <code className="text-ink">X-BalloCRM-Signature</code>. Failures retry for about 15 hours.
          The payloads are described in the API docs.
        </p>
        {!adding && (
          <AppButton variant="hero" icon={Plus} onClick={() => setAdding(true)}>
            Add endpoint
          </AppButton>
        )}
      </div>

      {fresh && (
        <div
          role="status"
          className="border-ink flex flex-col gap-2 rounded-[22px] border-[1.5px] p-4"
        >
          <p className="text-sm font-semibold">
            Copy the signing secret for {fresh.url} now. It won&apos;t be shown again.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code
              data-testid="new-webhook-secret"
              className="bg-soft min-w-0 flex-1 truncate rounded-full px-4 py-2.5 text-sm"
            >
              {fresh.secret}
            </code>
            <AppButton
              variant="secondary"
              icon={Copy}
              onClick={() => {
                void navigator.clipboard?.writeText(fresh.secret);
                notify.success("Secret copied");
              }}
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

      {adding && (
        <NewEndpointForm
          onDone={(made) => {
            setAdding(false);
            if (made) setFresh(made);
          }}
        />
      )}

      {view.endpoints.length === 0 ? (
        !adding && (
          <EmptyState
            title="No webhook endpoints yet"
            text="Add one to send record events to another system, like your ERP or a data warehouse."
            actions={null}
          />
        )
      ) : (
        <ul aria-label="Webhook endpoints" className="flex flex-col gap-3">
          {view.endpoints.map((e) => (
            <EndpointCard key={e.id} endpoint={e} />
          ))}
        </ul>
      )}
    </section>
  );
}

function EndpointCard({ endpoint: e }: { endpoint: EndpointRow }) {
  const fmt = useFormat();
  const [busy, start] = useTransition();
  const [deleting, setDeleting] = useState(false);
  const act = (work: () => Promise<{ ok: boolean; error?: { message: string } }>, done: string) =>
    start(async () => {
      const res = await work().catch(() => null);
      if (res?.ok) notify.success(done);
      else notify.error(res?.error?.message ?? "That didn't work. Try again.");
    });

  return (
    <li
      className="bg-soft flex min-w-0 flex-col gap-3 rounded-[22px] p-4"
      data-webhook-endpoint={e.url}
      data-webhook-active={e.active}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Webhook aria-hidden className="text-mute size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={e.url}>
          {e.url}
        </span>
        <Pill strong={e.active}>{e.active ? "On" : "Off"}</Pill>
        {e.failingSince && (
          <span data-webhook-failing>
            <Pill strong>Failing since {fmt.dateTime(e.failingSince)}</Pill>
          </span>
        )}
      </div>
      <p className="text-mute text-xs">
        {e.events.map((k) => EVENT_LABEL[k] ?? k).join(", ")} · secret ending {e.secretLast4} ·
        added {fmt.dateTime(e.createdAt)}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <AppButton
          size="sm"
          icon={Send}
          disabled={busy || !e.active}
          onClick={() => act(() => sendTestWebhookAction(e.id), "Test event queued")}
        >
          Send test event
        </AppButton>
        <AppButton
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() =>
            act(
              () => updateWebhookEndpointAction(e.id, { active: !e.active }),
              e.active ? "Endpoint switched off" : "Endpoint switched on",
            )
          }
        >
          {e.active ? "Switch off" : "Switch on"}
        </AppButton>
        <AppButton
          size="sm"
          variant="destructive"
          icon={Trash2}
          disabled={busy}
          onClick={() => setDeleting(true)}
        >
          Delete
        </AppButton>
      </div>

      <DeliveryLog deliveries={e.deliveries} />

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        destructive
        title="Delete this endpoint?"
        description={`Events stop going to ${e.url}, and its delivery log is removed. This can't be undone.`}
        actionLabel="Delete"
        busyLabel="Deleting"
        busy={busy}
        onConfirm={() =>
          start(async () => {
            const res = await deleteWebhookEndpointAction(e.id).catch(() => null);
            if (res?.ok) notify.success("Endpoint deleted");
            else notify.error(res?.error.message ?? "It wasn't deleted. Try again.");
            setDeleting(false);
          })
        }
      />
    </li>
  );
}

function DeliveryLog({ deliveries }: { deliveries: DeliveryRow[] }) {
  const fmt = useFormat();
  const [busy, start] = useTransition();
  if (deliveries.length === 0) {
    return (
      <p className="text-mute rounded-2xl bg-white/60 px-3 py-3 text-xs" data-webhook-log-empty>
        Nothing sent yet. Send a test event to check the endpoint.
      </p>
    );
  }
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-xs font-semibold">Delivery log</h3>
      <ul aria-label="Delivery log" className="flex flex-col gap-1">
        {deliveries.map((d) => (
          <li
            key={d.id}
            className="bg-card flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-3 py-2 text-xs"
            data-webhook-delivery={d.event}
            data-delivery-status={d.status}
          >
            <span className="font-semibold">{EVENT_LABEL[d.event] ?? d.event}</span>
            <Pill strong={d.status === "FAILED"}>{STATUS_LABEL[d.status]}</Pill>
            <span className="text-mute">
              {fmt.relative(d.createdAt)} · {d.attempts}{" "}
              {d.attempts === 1 ? "attempt" : "attempts"}
              {d.responseCode !== null ? ` · ${d.responseCode}` : ""}
              {d.status === "PENDING" && d.attempts > 0 && d.nextAttemptAt
                ? ` · next try ${fmt.relative(d.nextAttemptAt)}`
                : ""}
            </span>
            {d.lastError && d.status !== "SUCCEEDED" && (
              <span className="text-mute basis-full" data-delivery-error>
                {d.lastError}
              </span>
            )}
            {d.status !== "PENDING" && (
              <AppButton
                size="sm"
                variant="secondary"
                className="ml-auto"
                disabled={busy}
                aria-label={`Resend ${EVENT_LABEL[d.event] ?? d.event} from ${fmt.dateTime(d.createdAt)}`}
                onClick={() =>
                  start(async () => {
                    const res = await resendWebhookDeliveryAction(d.id).catch(() => null);
                    if (res?.ok) notify.success("Queued to send again");
                    else notify.error(res?.error.message ?? "It wasn't resent. Try again.");
                  })
                }
              >
                Resend
              </AppButton>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function NewEndpointForm({
  onDone,
}: {
  onDone: (made: { url: string; secret: string } | null) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  return (
    <form
      aria-label="New webhook endpoint"
      noValidate
      className="bg-soft flex flex-col gap-1 rounded-[22px] p-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.currentTarget);
        const url = String(fd.get("url") ?? "");
        const events = fd.getAll("events").map(String);
        start(async () => {
          const res = await createWebhookEndpointAction({ url, events });
          if (res.ok) {
            notify.success("Endpoint added");
            onDone({ url: res.data.url, secret: res.data.secret });
            return;
          }
          setErrors(res.error.fields ?? {});
          if (!res.error.fields) notify.error(res.error.message);
        });
      }}
    >
      <PillField
        name="url"
        label="Address"
        help="A public https:// address, like https://hooks.example.com/crm."
        inputMode="url"
        error={errors.url}
        autoFocus
      />
      <fieldset
        className="flex flex-col gap-2 pt-3"
        aria-describedby={errors.events ? "wh-events-err" : undefined}
      >
        <legend className="mb-2 text-[13px] font-semibold">Events to send</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          {WEBHOOK_EVENTS.map((e) => (
            <label key={e.key} className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" name="events" value={e.key} className="size-4" />
              {e.label}
            </label>
          ))}
        </div>
        {errors.events && (
          <span id="wh-events-err" role="alert" className="text-danger pl-1 text-xs">
            {errors.events}
          </span>
        )}
      </fieldset>
      <div className="mt-4 flex gap-2">
        <AppButton type="submit" loading={saving}>
          Add endpoint
        </AppButton>
        <AppButton type="button" variant="secondary" onClick={() => onDone(null)} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
