"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PhoneCall } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { callListAction, callSettingsAction } from "@/modules/calls/actions";
import { listProgress, nextInList } from "@/modules/calls/service";
import type { CallList, CallListSource, CallSettings } from "@/modules/calls/types";
import { formatPhone } from "@/modules/accounts/phone";

import { CallPanel, type CallPerson } from "./call-panel";

const CONTENT =
  "bg-card text-ink max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-24px))] max-w-none gap-0 overflow-y-auto rounded-[28px] border-0 p-6 sm:max-w-none";

/** The caller's settings, read when a call dialog opens. */
function useCallSettings(open: boolean) {
  const [settings, setSettings] = useState<CallSettings | "error" | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void callSettingsAction().then((res) => {
      if (live) setSettings(res.ok ? res.data : "error");
    });
    return () => {
      live = false;
    };
  }, [open]);
  return [settings, setSettings] as const;
}

const LOAD_ERROR = "Calling didn't load. Close this and try again.";

/** A dialog for one call to a contact or a lead (E14-11). */
export function CallDialog({
  person,
  open,
  onOpenChange,
}: {
  person: CallPerson;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [settings, setSettings] = useCallSettings(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={CONTENT}>
        <DialogTitle className="text-xl font-semibold">Call</DialogTitle>
        <DialogDescription className="text-mute mt-1 mb-4 text-sm">
          The call is logged with its time, length and outcome when it ends.
        </DialogDescription>
        {settings === null ? (
          <GhostRows count={3} />
        ) : settings === "error" ? (
          <p role="alert" className="text-danger text-sm">
            {LOAD_ERROR}
          </p>
        ) : !settings.canCall ? (
          <p className="text-mute text-sm">Your role can read records but not place calls.</p>
        ) : (
          <CallPanel
            person={person}
            settings={settings}
            onSettings={setSettings}
            onDone={(called) => {
              onOpenChange(false);
              if (called) router.refresh();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * A button that opens a call list (E14-11): the leads of the current filter, or the user's
 * call tasks that are due, called one after another. People on the do-not-contact list are
 * skipped, and so are people with no number.
 */
export function CallListButton({
  source,
  params = {},
  label = "Call list",
  count,
  className,
  iconOnly = false,
}: {
  source: CallListSource;
  params?: { q?: string; status?: string[] };
  label?: string;
  /** How many calls are due today, shown beside the label (the label hides on a phone). */
  count?: number;
  className?: string;
  /** Just the icon, named on hover and to screen readers (phone toolbars). */
  iconOnly?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useCallSettings(open);
  const [list, setList] = useState<CallList | "error" | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [called, setCalled] = useState(0);
  const [finished, setFinished] = useState(false);

  function start() {
    setOpen(true);
    setList(null);
    setKey(null);
    setCalled(0);
    setFinished(false);
    void callListAction({ source, ...params }).then((res) => {
      if (!res.ok) return setList("error");
      setList(res.data);
      const first = nextInList(res.data.items, null);
      setKey(first?.key ?? null);
      setFinished(first === null);
    });
  }

  function close(next: boolean) {
    setOpen(next);
    if (!next && called > 0) router.refresh();
  }

  const items = list && list !== "error" ? list.items : [];
  const current = items.find((i) => i.key === key) ?? null;
  const blocked = items.filter((i) => i.blocked);
  const progress = current ? listProgress(items, current.key) : null;
  const upcoming = current
    ? items.slice(items.findIndex((i) => i.key === current.key) + 1).filter((i) => !i.blocked)
    : [];

  function advance(wasCalled: boolean) {
    if (wasCalled) setCalled((n) => n + 1);
    const next = current ? nextInList(items, current.key) : null;
    setKey(next?.key ?? null);
    setFinished(next === null);
  }

  return (
    <>
      {iconOnly ? (
        <button
          type="button"
          onClick={start}
          aria-label={label}
          title={label}
          className="bg-soft hover:bg-line inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-colors"
        >
          <PhoneCall aria-hidden className="size-4" />
        </button>
      ) : (
        <AppButton
          variant="tertiary"
          icon={PhoneCall}
          onClick={start}
          className={className}
          aria-label={
            count === undefined
              ? undefined
              : `${label}: ${count} call ${count === 1 ? "task" : "tasks"} due today`
          }
        >
          {count === undefined ? (
            label
          ) : (
            <>
              <span className="max-[720px]:hidden">{label}</span>
              <span className="bg-soft text-ink rounded-full px-1.5 text-[11.5px] font-bold tabular-nums">
                {count}
              </span>
            </>
          )}
        </AppButton>
      )}
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className={CONTENT}>
          <DialogTitle className="text-xl font-semibold">
            Call list{progress ? ` · ${progress.position} of ${progress.total}` : ""}
          </DialogTitle>
          <DialogDescription className="text-mute mt-1 mb-4 text-sm">
            {source === "leads"
              ? "The leads this list shows, one after another."
              : "Your call tasks that are due, oldest first."}
          </DialogDescription>

          {list === null || settings === null ? (
            <GhostRows count={4} />
          ) : list === "error" || settings === "error" ? (
            <p role="alert" className="text-danger text-sm">
              {LOAD_ERROR}
            </p>
          ) : !settings.canCall ? (
            <p className="text-mute text-sm">Your role can read records but not place calls.</p>
          ) : finished || !current ? (
            <div className="flex flex-col gap-3">
              <p className="font-semibold">
                {items.length - blocked.length === 0
                  ? "Nobody to call"
                  : called === 0
                    ? "That's the end of the list"
                    : called === 1
                      ? "Done: 1 call made"
                      : `Done: ${called} calls made`}
              </p>
              {items.length - blocked.length === 0 && (
                <p className="text-mute text-sm">
                  {source === "leads"
                    ? "No lead in this list has a phone number that can be called. Change the filter, or add numbers to the leads."
                    : "You have no call tasks due today. Add a task of the kind Call to a lead or an account and it shows here when it is due."}
                </p>
              )}
              <Notes list={list} blocked={blocked.length} />
              <div>
                <AppButton onClick={() => close(false)}>Close</AppButton>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <CallPanel
                key={current.key}
                person={{
                  target: current.target,
                  name: current.name,
                  about: current.about,
                  phone: current.phone,
                  taskTitle: current.task?.title,
                }}
                settings={settings}
                onSettings={setSettings}
                onDone={advance}
                doneLabel="Next"
              />
              {upcoming.length > 0 && (
                <div className="border-line border-t pt-3">
                  <p className="text-mute mb-1 text-xs font-semibold">Up next</p>
                  <ul className="flex flex-col gap-0.5 text-sm">
                    {upcoming.slice(0, 4).map((i) => (
                      <li key={i.key} className="flex justify-between gap-3">
                        <span className="min-w-0 truncate">{i.name}</span>
                        <span className="text-mute shrink-0">{formatPhone(i.phone)}</span>
                      </li>
                    ))}
                    {upcoming.length > 4 && (
                      <li className="text-mute text-xs">and {upcoming.length - 4} more</li>
                    )}
                  </ul>
                </div>
              )}
              <Notes list={list} blocked={blocked.length} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** What the list left out, and why. */
function Notes({ list, blocked }: { list: CallList; blocked: number }) {
  const lines = [
    blocked > 0
      ? `${blocked} on the do-not-contact list ${blocked === 1 ? "is" : "are"} skipped.`
      : null,
    list.withoutPhone > 0
      ? `${list.withoutPhone} with no phone number ${list.withoutPhone === 1 ? "is" : "are"} left out.`
      : null,
    list.capped ? "The list holds the first 100; come back for the rest." : null,
  ].filter(Boolean);
  if (lines.length === 0) return null;
  return <p className="text-mute text-xs">{lines.join(" ")}</p>;
}
