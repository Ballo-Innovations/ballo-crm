"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, EyeOff, Mail, RefreshCw, Send } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { GhostRows } from "@/components/shared/page-states";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  disconnectMailboxAction,
  mailboxViewAction,
  markSyncedPrivateAction,
  saveMailboxOptionsAction,
  saveSyncFullBodyAction,
  syncMailboxAction,
} from "@/modules/mailsync/actions";
import { MAILBOX_PROVIDERS, PROVIDER_LABEL } from "@/modules/mailsync/service";
import type { MailboxRow, MailboxView } from "@/modules/mailsync/types";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; view: MailboxView };

const CHIP = "bg-soft text-mute rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap";

/**
 * A user's own mailbox and calendar (E17-05): connect, choose what syncs, see what the sync
 * added, take an item back out, and disconnect. Opens from Engagement, and by itself when the
 * provider sends the user back.
 */
export function MailboxSync() {
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const connected = search.get("mailboxConnected");
  const refused = search.get("mailboxError");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ status: "loading" });
  const [agreed, setAgreed] = useState(false);
  const [leaving, setLeaving] = useState<MailboxRow | null>(null);
  const [remove, setRemove] = useState(false);
  const [busy, start] = useTransition();

  const load = useCallback(async () => {
    const res = await mailboxViewAction();
    setState(res.ok ? { status: "ready", view: res.data } : { status: "error" });
  }, []);

  // Back from the provider: say what happened, open the dialog and tidy the address.
  useEffect(() => {
    if (!connected && !refused) return;
    if (connected) notify.success(`Connected ${connected}`);
    if (refused) notify.error(refused);
    setOpen(true);
    const next = new URLSearchParams(search.toString());
    next.delete("mailboxConnected");
    next.delete("mailboxError");
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
  }, [connected, refused, pathname, router, search]);

  useEffect(() => {
    if (!open) return;
    setState({ status: "loading" });
    void load();
  }, [open, load]);

  const view = state.status === "ready" ? state.view : null;

  const sync = (c: MailboxRow) =>
    start(async () => {
      const res = await syncMailboxAction(c.id);
      if (!res.ok) return void notify.error(res.error.message);
      if (res.data.error) notify.error(res.data.error);
      else {
        notify.success(
          res.data.added
            ? `Added ${res.data.added} to the timeline`
            : "Up to date. Nothing new with people you know.",
        );
      }
      await load();
      router.refresh();
    });

  const options = (
    c: MailboxRow,
    patch: Partial<Pick<MailboxRow, "syncMail" | "syncCalendar" | "sendAs">>,
  ) =>
    start(async () => {
      const res = await saveMailboxOptionsAction({
        connectionId: c.id,
        syncMail: c.syncMail,
        syncCalendar: c.syncCalendar,
        ...patch,
      });
      if (!res.ok) notify.error(res.error.message);
      await load();
    });

  const makePrivate = (itemId: string) =>
    start(async () => {
      const res = await markSyncedPrivateAction(itemId);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Removed. It will not be synced again.");
      await load();
      router.refresh();
    });

  const disconnect = () =>
    start(async () => {
      if (!leaving) return;
      const res = await disconnectMailboxAction({ connectionId: leaving.id, remove });
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(
        remove && res.data.removed
          ? `Disconnected. ${res.data.removed} synced items were removed.`
          : "Disconnected",
      );
      setLeaving(null);
      setRemove(false);
      await load();
      router.refresh();
    });

  const fullBody = (on: boolean) =>
    start(async () => {
      const res = await saveSyncFullBodyAction(on);
      if (!res.ok) notify.error(res.error.message);
      await load();
    });

  const free = view
    ? MAILBOX_PROVIDERS.filter((p) => !view.connections.some((c) => c.provider.toLowerCase() === p))
    : [];

  return (
    <>
      <AppButton icon={Mail} size="sm" onClick={() => setOpen(true)}>
        Mailbox sync
      </AppButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card text-ink max-h-[calc(100dvh-32px)] w-[min(640px,calc(100vw-24px))] max-w-none gap-0 overflow-y-auto rounded-[28px] border-0 p-6 sm:max-w-none">
          <DialogTitle className="text-xl font-semibold">Mailbox and calendar sync</DialogTitle>
          <DialogDescription className="text-mute mt-1 text-sm">
            Connect your own mailbox and calendar. Email and meetings with your contacts and open
            leads are added to their timelines. Everything else stays in your mailbox.
          </DialogDescription>

          {state.status === "loading" ? (
            <div className="mt-5">
              <GhostRows count={3} />
            </div>
          ) : state.status === "error" || !view ? (
            <p className="text-mute mt-5 text-sm">
              Your mailbox settings didn&apos;t load.{" "}
              <button
                type="button"
                className="text-ink font-semibold underline"
                onClick={() => void load()}
              >
                Try again
              </button>
            </p>
          ) : (
            <div className="mt-5 flex flex-col gap-5">
              {view.connections.map((c) => (
                <section
                  key={c.id}
                  aria-label={`${c.address} mailbox`}
                  className="border-line flex flex-col gap-3 rounded-2xl border p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-sm font-semibold">{c.address}</p>
                    <span className={CHIP}>
                      {PROVIDER_LABEL[c.provider === "GOOGLE" ? "google" : "microsoft"]}
                    </span>
                    {c.status === "ERROR" && (
                      <span className="bg-danger/10 text-danger rounded-full px-2 py-0.5 text-[11px] font-medium">
                        Needs reconnecting
                      </span>
                    )}
                  </div>
                  <p className="text-mute text-xs">
                    {c.lastSyncAt ? `Last read ${fmt.dateTime(c.lastSyncAt)}` : "Not read yet"}
                    {` · ${c.added} on timelines`}
                  </p>
                  {c.lastError && (
                    <p role="alert" className="text-danger text-sm">
                      {c.lastError}
                    </p>
                  )}
                  <label className="flex items-center gap-3 text-sm">
                    <Switch
                      checked={c.syncMail}
                      disabled={busy}
                      onCheckedChange={(on) => options(c, { syncMail: on })}
                      aria-label="Sync email"
                    />
                    <Mail aria-hidden className="size-4" />
                    <span>Email with contacts and open leads</span>
                  </label>
                  <label className="flex items-center gap-3 text-sm">
                    <Switch
                      checked={c.syncCalendar}
                      disabled={busy}
                      onCheckedChange={(on) => options(c, { syncCalendar: on })}
                      aria-label="Sync meetings"
                    />
                    <CalendarDays aria-hidden className="size-4" />
                    <span>Meetings with contacts and open leads</span>
                  </label>
                  <label className="flex items-start gap-3 text-sm">
                    <Switch
                      checked={c.sendAs}
                      disabled={busy}
                      onCheckedChange={(on) => options(c, { sendAs: on })}
                      aria-label="Send my email from this mailbox"
                    />
                    <Send aria-hidden className="mt-0.5 size-4" />
                    <span>
                      Send my email from this mailbox
                      <span className="text-mute block text-xs">
                        {c.sendAs
                          ? `Email you send from threads, templates and sequences goes out as ${c.address}. Sent ${c.sent.hour} of ${c.sent.hourLimit} this hour, ${c.sent.day} of ${c.sent.dayLimit} today. Past the limit a sequence waits.`
                          : "Off: your email goes out through the shared sender."}
                      </span>
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {c.status === "ERROR" ? (
                      <a
                        href={`/mailbox/${c.provider.toLowerCase()}/connect`}
                        className="bg-ink text-shell inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold"
                      >
                        Connect again
                      </a>
                    ) : (
                      <AppButton size="sm" icon={RefreshCw} loading={busy} onClick={() => sync(c)}>
                        Sync now
                      </AppButton>
                    )}
                    <AppButton size="sm" variant="ghost" onClick={() => setLeaving(c)}>
                      Disconnect
                    </AppButton>
                  </div>
                </section>
              ))}

              {free.length > 0 && (
                <section aria-label="Connect a mailbox" className="flex flex-col gap-3">
                  {view.connections.length === 0 && (
                    <p className="text-sm font-semibold">No mailbox connected yet</p>
                  )}
                  <ul className="text-mute list-disc pl-5 text-sm">
                    <li>Only mail and meetings with a contact or an open lead are copied.</li>
                    <li>
                      Mail between colleagues, newsletters, no-reply senders and anything marked
                      private is skipped.
                    </li>
                    <li>
                      {view.fullBody
                        ? "The subject, people, time and full text are kept."
                        : "The subject, people, time and a short snippet are kept, not the full text."}
                    </li>
                    <li>You can take any item back out, or disconnect and remove them all.</li>
                  </ul>
                  <label className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4"
                      checked={agreed}
                      onChange={(e) => setAgreed(e.target.checked)}
                    />
                    <span>I want my email and meetings with these people added to the CRM.</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {free.map((p) =>
                      !view.available[p] ? (
                        <span key={p} className={CHIP} title="Not set up on this server yet">
                          {PROVIDER_LABEL[p]}: not available yet
                        </span>
                      ) : agreed ? (
                        <a
                          key={p}
                          href={`/mailbox/${p}/connect`}
                          className="bg-ink text-shell inline-flex h-10 items-center rounded-full px-5 text-sm font-semibold"
                        >
                          Connect {PROVIDER_LABEL[p]}
                        </a>
                      ) : (
                        <AppButton key={p} disabled>
                          Connect {PROVIDER_LABEL[p]}
                        </AppButton>
                      ),
                    )}
                  </div>
                </section>
              )}

              {view.connections.length > 0 && (
                <section aria-label="Recently synced" className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">Recently synced</h3>
                  {view.recent.length === 0 ? (
                    <p className="text-mute text-sm">
                      Nothing yet. Mail and meetings with people you know appear here after the next
                      sync.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {view.recent.map((r) => (
                        <li
                          key={r.id}
                          className="border-line flex items-center gap-3 rounded-xl border px-3 py-2 text-sm"
                        >
                          {r.kind === "MEETING" ? (
                            <CalendarDays aria-hidden className="size-4 shrink-0" />
                          ) : (
                            <Mail aria-hidden className="size-4 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{r.title}</p>
                            <p className="text-mute truncate text-xs">
                              <Link href={r.href} className="underline">
                                {r.on}
                              </Link>
                              {` · ${fmt.dateTime(r.at)}`}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => makePrivate(r.id)}
                            className="text-mute hover:text-ink inline-flex shrink-0 items-center gap-1 text-xs font-semibold disabled:opacity-50"
                            aria-label={`Mark "${r.title}" private and remove it`}
                          >
                            <EyeOff aria-hidden className="size-4" />
                            Private
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {view.canSetFullBody && (
                <label className="border-line flex items-start gap-3 border-t pt-4 text-sm">
                  <Switch
                    checked={view.fullBody}
                    disabled={busy}
                    onCheckedChange={fullBody}
                    aria-label="Keep the full text of synced email"
                  />
                  <span>
                    Keep the full text of synced email, for everyone in the organisation
                    <span className="text-mute block text-xs">
                      Off: only the subject, people, time and a short snippet are kept.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!leaving}
        onOpenChange={(next) => {
          if (!next) {
            setLeaving(null);
            setRemove(false);
          }
        }}
        title={`Disconnect ${leaving?.address ?? "this mailbox"}?`}
        description="Nothing more will be read from it. You can connect it again later."
        actionLabel="Disconnect"
        busyLabel="Disconnecting"
        destructive
        busy={busy}
        onConfirm={disconnect}
      >
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={remove}
            onChange={(e) => setRemove(e.target.checked)}
          />
          <span>
            Also remove the {leaving?.added ?? 0} emails and meetings it added to timelines
          </span>
        </label>
      </ConfirmDialog>
    </>
  );
}
