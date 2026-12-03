"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Plus, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { EmptyState, LoaderPill, NoResults } from "@/components/shared/page-states";
import { formatDate, formatTime } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { markReadAction, searchContactsAction } from "@/modules/messages/actions";
import {
  CHANNEL_LABEL,
  MESSAGE_CHANNELS,
  type ChannelFilter,
  type ContactChoice,
  type ConversationRow,
  type MessagesParams,
  type Thread,
} from "@/modules/messages/types";

import { AccountPanel } from "./account-panel";
import { CHANNEL_ICON, ThreadView } from "./thread-view";

/** How often the open page checks for replies and receipts (only while the tab is visible). */
const REFRESH_MS = 20_000;

type List = { rows: ConversationRow[]; total: number; unread: number };

function toQuery(p: Partial<MessagesParams>): string {
  const q = new URLSearchParams();
  if (p.q) q.set("q", p.q);
  if (p.channel && p.channel !== "all") q.set("channel", p.channel);
  if (p.unread) q.set("unread", "1");
  if (p.contactId) q.set("c", p.contactId);
  return q.toString();
}

/** "10:42" today, else "28 Nov". */
function when(at: Date, now: Date): string {
  return formatDate(at) === formatDate(now) ? formatTime(at) : formatDate(at, { year: false });
}

/** The Messages page (E9-10): conversations, the open thread and the account beside it. */
export function MessagesInbox({
  params,
  list,
  thread,
  canSend,
}: {
  params: MessagesParams;
  list: List;
  thread: Thread | null;
  canSend: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [search, setSearch] = useState(params.q);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [focusComposer, setFocusComposer] = useState(false);
  const now = new Date();

  // The filters last asked for. A navigation takes a moment, and `params` stays on the old
  // filters until it lands: building the next URL from these keeps a quick second change (or
  // the search debounce) from bringing back a filter that was just cleared.
  const wanted = useRef(params);
  useEffect(() => {
    wanted.current = params;
  }, [params]);

  const go = useCallback(
    (patch: Partial<MessagesParams>) => {
      const next = { ...wanted.current, ...patch };
      wanted.current = next;
      const qs = toQuery(next);
      startNav(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    },
    [pathname, router],
  );

  // Search as you type, a beat after the last key.
  useEffect(() => {
    if (search.trim() === wanted.current.q) return;
    const t = setTimeout(() => go({ q: search.trim() }), 300);
    return () => clearTimeout(t);
  }, [search, go]);

  // Replies and delivery receipts arrive through the webhook: look for them while the tab is open.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [router]);

  // Opening a conversation reads its replies.
  const openRow = list.rows.find((r) => r.contactId === params.contactId);
  const openUnread = !!openRow?.unread;
  useEffect(() => {
    if (!params.contactId || !openUnread) return;
    void markReadAction(params.contactId).then((r) => {
      if (r.ok && r.data.marked > 0) router.refresh();
    });
  }, [params.contactId, openUnread, router]);

  const open = (contactId: string | null, focus = false) => {
    setFocusComposer(focus);
    setInfoOpen(false);
    go({ contactId });
  };

  const filtered = !!params.q || params.channel !== "all" || params.unread;
  const empty = list.total === 0 && !thread;

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[26px] font-bold tracking-tight">Messages</h1>
        {canSend && !empty && (
          <AppButton variant="hero" icon={Plus} onClick={() => setPickerOpen(true)}>
            New message
          </AppButton>
        )}
      </div>

      {empty ? (
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <EmptyState
            title="No messages yet"
            text="Message a customer contact by SMS, email or WhatsApp. Their replies land here, beside the account."
            actions={
              canSend ? (
                <AppButton variant="hero" icon={Plus} onClick={() => setPickerOpen(true)}>
                  New message
                </AppButton>
              ) : (
                <span className="text-mute text-sm">
                  Your role can read messages but not send them.
                </span>
              )
            }
          />
        </section>
      ) : (
        <div className="relative flex min-h-[560px] flex-1 gap-4 md:max-h-[calc(100dvh-150px)]">
          {/* Conversations */}
          <section
            aria-label="Conversations"
            className={cn(
              "bg-card rounded-card flex min-h-0 w-full flex-col md:w-[300px] md:shrink-0",
              params.contactId && "max-md:hidden",
            )}
          >
            <div className="flex flex-col gap-3 p-4 pb-3">
              <label className="bg-soft flex h-10 items-center gap-2 rounded-full px-3.5">
                <Search aria-hidden className="text-mute size-4 shrink-0" />
                <span className="sr-only">Search conversations</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name or account"
                  className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </label>
              <div
                role="group"
                aria-label="Filter conversations"
                className="flex flex-wrap gap-1.5"
              >
                {(["all", ...MESSAGE_CHANNELS] as ChannelFilter[]).map((c) => (
                  <FilterPill key={c} on={params.channel === c} onClick={() => go({ channel: c })}>
                    {c === "all" ? "All" : CHANNEL_LABEL[c]}
                  </FilterPill>
                ))}
                <FilterPill on={params.unread} onClick={() => go({ unread: !params.unread })}>
                  Unread{list.unread > 0 ? ` · ${list.unread}` : ""}
                </FilterPill>
              </div>
            </div>
            <div className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              {navigating && (
                <div className="absolute inset-x-0 top-1 z-10 flex justify-center">
                  <LoaderPill label="Loading" />
                </div>
              )}
              {list.rows.length === 0 ? (
                <NoResults
                  title="No conversations match"
                  text={
                    filtered ? "Try another name, channel or the All filter." : "Nothing here yet."
                  }
                  onClear={() => {
                    setSearch("");
                    go({ q: "", channel: "all", unread: false });
                  }}
                />
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {list.rows.map((r) => (
                    <li key={r.contactId}>
                      <ConversationItem
                        row={r}
                        active={r.contactId === params.contactId}
                        now={now}
                        onOpen={() => open(r.contactId)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* Thread */}
          <section
            aria-label="Conversation"
            className={cn(
              "bg-card rounded-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
              !params.contactId && "max-md:hidden",
            )}
          >
            {thread ? (
              <ThreadView
                key={thread.contact.id}
                thread={thread}
                canSend={canSend}
                focusComposer={focusComposer}
                onBack={() => open(null)}
                onInfo={() => setInfoOpen(true)}
                onSent={() => router.refresh()}
              />
            ) : params.contactId ? (
              <div className="m-auto flex max-w-[320px] flex-col items-center gap-3 p-6 text-center">
                <h2 className="text-lg font-semibold">That conversation is not available</h2>
                <p className="text-mute text-sm">
                  The contact may have been removed, or it is on an account you cannot see.
                </p>
                <AppButton variant="secondary" onClick={() => open(null)}>
                  Back to conversations
                </AppButton>
              </div>
            ) : (
              <div className="m-auto flex max-w-[300px] flex-col items-center gap-2 p-6 text-center">
                <h2 className="text-lg font-semibold">Pick a conversation</h2>
                <p className="text-mute text-sm">
                  Choose someone on the left{canSend ? ", or start a new message" : ""}.
                </p>
              </div>
            )}
          </section>

          {/* Account panel: a column from 1280px, an overlay below */}
          {thread && (
            <aside
              aria-label="Account"
              className={cn(
                "bg-card rounded-card min-h-0 overflow-y-auto p-5",
                "xl:static xl:block xl:w-[300px] xl:shrink-0 xl:shadow-none",
                infoOpen
                  ? "absolute inset-0 z-20 shadow-[0_24px_80px_rgb(0_0_0/0.25)] md:inset-y-0 md:right-0 md:left-auto md:w-[340px]"
                  : "hidden",
              )}
              onKeyDown={(e) => {
                if (e.key === "Escape") setInfoOpen(false);
              }}
            >
              <AccountPanel
                account={thread.account}
                contact={thread.contact}
                onClose={infoOpen ? () => setInfoOpen(false) : undefined}
              />
            </aside>
          )}
        </div>
      )}

      {canSend && (
        <ContactPicker
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onPick={(id) => {
            setPickerOpen(false);
            open(id, true);
          }}
        />
      )}
    </>
  );
}

function FilterPill({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-8 rounded-full border px-3 text-xs font-semibold whitespace-nowrap transition-colors",
        on ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
      )}
    >
      {children}
    </button>
  );
}

function ConversationItem({
  row: r,
  active,
  now,
  onOpen,
}: {
  row: ConversationRow;
  active: boolean;
  now: Date;
  onOpen: () => void;
}) {
  const Icon = CHANNEL_ICON[r.lastChannel];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? "true" : undefined}
      data-conversation={r.contactId}
      className={cn(
        "flex w-full items-start gap-3 rounded-2xl p-2.5 text-left transition-colors",
        active ? "outline-ink bg-soft outline-2 -outline-offset-2" : "hover:bg-soft",
      )}
    >
      <EntityAvatar name={r.name} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-sm",
              r.unread ? "font-bold" : "font-semibold",
            )}
          >
            {r.name}
          </span>
          <span className="text-mute shrink-0 text-[11px] tabular-nums">{when(r.lastAt, now)}</span>
        </span>
        <span className="text-mute block truncate text-xs">{r.accountName}</span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <Icon aria-hidden className="text-mute size-3 shrink-0" />
          <span className="sr-only">{CHANNEL_LABEL[r.lastChannel]}:</span>
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs",
              r.unread ? "text-ink font-semibold" : "text-mute",
            )}
          >
            {r.preview}
          </span>
          {r.unread && (
            <span className="bg-ink size-2 shrink-0 rounded-full">
              <span className="sr-only">Unread</span>
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/** New message: search contacts or accounts; each shows the channels it can receive. */
function ContactPicker({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (contactId: string) => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ContactChoice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => input.current?.focus(), 50);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const n = ++seq.current;
    const t = setTimeout(
      async () => {
        const r = await searchContactsAction(q);
        if (n !== seq.current) return;
        if (r.ok) {
          setResults(r.data);
          setFailed(false);
        } else {
          setFailed(true);
          notify.error(r.error.message);
        }
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [q, open]);

  return (
    <DockedDrawer
      open={open}
      onClose={onClose}
      title="New message"
      subtitle="Pick a contact to message"
    >
      <label className="bg-soft flex h-11 shrink-0 items-center gap-2 rounded-full px-4">
        <Search aria-hidden className="text-mute size-4 shrink-0" />
        <span className="sr-only">Search contacts or accounts</span>
        <input
          ref={input}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a contact or account"
          className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      {results === null && !failed ? (
        <LoaderPill label="Loading contacts" />
      ) : failed ? (
        <p className="text-mute text-sm">
          Contacts didn&apos;t load. Change the search to try again.
        </p>
      ) : results && results.length === 0 ? (
        <p className="text-mute py-6 text-center text-sm">
          No contacts match {q ? `"${q}"` : ""}. Add the contact on its account first.
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5" aria-label="Contacts">
          {results?.map((c) => {
            const none = !c.channels.sms && !c.channels.email;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  disabled={none}
                  onClick={() => onPick(c.id)}
                  className="hover:bg-soft flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <EntityAvatar name={c.name} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{c.name}</span>
                    <span className="text-mute block truncate text-xs">
                      {c.title ? `${c.title} · ` : ""}
                      {c.accountName}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1" aria-label={channelsLabel(c)}>
                    {MESSAGE_CHANNELS.map((ch) => {
                      const Icon = CHANNEL_ICON[ch];
                      return (
                        <span
                          key={ch}
                          aria-hidden
                          title={`${CHANNEL_LABEL[ch]}${c.channels[ch] ? "" : " (not on file)"}`}
                          className={cn(
                            "grid size-7 place-items-center rounded-full",
                            c.channels[ch] ? "bg-soft text-ink" : "text-mute opacity-35",
                          )}
                        >
                          <Icon className="size-3.5" />
                        </span>
                      );
                    })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </DockedDrawer>
  );
}

function channelsLabel(c: ContactChoice): string {
  const on = MESSAGE_CHANNELS.filter((ch) => c.channels[ch]).map((ch) => CHANNEL_LABEL[ch]);
  return on.length ? `Can receive ${on.join(", ")}` : "No phone or email on file";
}
