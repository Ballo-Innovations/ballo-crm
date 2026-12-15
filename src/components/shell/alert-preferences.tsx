"use client";

import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { Switch } from "@/components/ui/switch";
import {
  getAlertPreferencesAction,
  saveAlertPreferencesAction,
} from "@/modules/leadalerts/actions";
import type { AlertPreferences } from "@/modules/leadalerts/types";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; prefs: AlertPreferences };

/**
 * A person's own email choices, inside the bell's panel (E13-48): alerts for their leads, and
 * for managers and admins the morning digest. Each switch saves as it is turned.
 */
export function AlertPreferencesView({ onBack }: { onBack: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [saving, setSaving] = useState(false);

  async function load() {
    setState({ status: "loading" });
    const r = await getAlertPreferencesAction();
    setState(r.ok ? { status: "ready", prefs: r.data } : { status: "error" });
  }

  useEffect(() => {
    void load();
  }, []);

  async function change(patch: Partial<Pick<AlertPreferences, "leadAlertEmail" | "leadDigest">>) {
    if (state.status !== "ready") return;
    const before = state.prefs;
    const next = { ...before, ...patch };
    setState({ status: "ready", prefs: next });
    setSaving(true);
    const r = await saveAlertPreferencesAction({
      leadAlertEmail: next.leadAlertEmail,
      leadDigest: next.leadDigest,
    });
    setSaving(false);
    if (r.ok) {
      notify.success("Saved");
    } else {
      setState({ status: "ready", prefs: before });
      notify.error(r.error.message);
    }
  }

  return (
    <>
      <div className="border-line flex items-center gap-1 border-b px-2 py-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to notifications"
          className="hover:bg-soft grid size-9 place-items-center rounded-full transition-colors"
        >
          <ArrowLeft aria-hidden className="size-4" />
        </button>
        <h2 className="flex-1 text-[15px] font-semibold">Email alerts</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {state.status === "loading" && (
          <div className="flex flex-col gap-4" role="status" aria-label="Loading your choices">
            {[0, 1].map((i) => (
              <span key={i} className="bg-soft h-12 animate-pulse rounded-2xl" />
            ))}
          </div>
        )}
        {state.status === "error" && (
          <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center">
            <p className="text-sm font-semibold">Couldn&apos;t load your choices</p>
            <button
              type="button"
              onClick={() => void load()}
              className="bg-soft hover:bg-line rounded-full px-4 py-2 text-[13px] font-semibold"
            >
              Retry
            </button>
          </div>
        )}
        {state.status === "ready" && (
          <div className="flex flex-col gap-5">
            <Row
              id="pref-lead-alerts"
              title="Lead alerts"
              help="An email when a lead is given to you or a customer writes on one of yours. Gold leads and messages come at once; the rest come together every 15 minutes."
              checked={state.prefs.leadAlertEmail}
              disabled={saving}
              onChange={(v) => void change({ leadAlertEmail: v })}
            />
            {state.prefs.digestOffered && (
              <Row
                id="pref-lead-digest"
                title="Morning digest"
                help="At 08:00: suggested leads waiting for review, leads with no first response in 24 hours, and lead sources that failed."
                checked={state.prefs.leadDigest}
                disabled={saving}
                onChange={(v) => void change({ leadDigest: v })}
              />
            )}
            <p className="text-mute text-xs">
              {state.prefs.email
                ? `Emails go to ${state.prefs.email}. The bell shows every alert either way.`
                : "The bell shows every alert either way."}
            </p>
          </div>
        )}
      </div>
    </>
  );
}

function Row(props: {
  id: string;
  title: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label htmlFor={props.id} className="text-sm font-semibold">
          {props.title}
        </label>
        <p id={`${props.id}-help`} className="text-mute text-[13px] leading-snug">
          {props.help}
        </p>
      </div>
      <Switch
        id={props.id}
        aria-describedby={`${props.id}-help`}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={props.onChange}
        className="mt-1"
      />
    </div>
  );
}
