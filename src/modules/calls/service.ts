// calls module (E14-11) - pure logic: what a logged call says and what comes next.
// Unit-tested in `service.test.ts`. The outcome mapping itself (provider words to an outcome)
// is `mapCallOutcome` in the integrations module, beside the adapters that use it.

import { formatCallDuration } from "@/modules/integrations/duration";
import type { CallOutcome, CallState } from "@/modules/integrations/types";

import type { CallListItem } from "./types";

export const OUTCOME_LABEL: Record<CallOutcome, string> = {
  ANSWERED: "Answered",
  NO_ANSWER: "No answer",
  BUSY: "Busy",
  VOICEMAIL: "Voicemail",
};

/** One line for the timeline: "Answered · 3m 20s", "Voicemail · message left", "Ringing". */
export function callSummary(
  state: Pick<CallState, "ended" | "outcome" | "durationSeconds" | "voicemailLeft">,
): string {
  if (state.ended === false) return "Ringing";
  const outcome = state.outcome ?? "ANSWERED";
  const parts = [OUTCOME_LABEL[outcome]];
  if (outcome === "ANSWERED" && state.durationSeconds) {
    parts.push(formatCallDuration(state.durationSeconds));
  }
  if (state.voicemailLeft) parts.push("message left");
  return parts.join(" · ");
}

/** What is kept about a call beside its text, on the event or the lead message. */
export function callMeta(
  state: CallState,
  startedAt: Date,
  logId: string | null,
): Record<string, string | number | boolean | null> {
  return {
    callId: state.callId,
    direction: "OUT",
    startedAt: startedAt.toISOString(),
    ended: state.ended !== false,
    outcome: state.ended === false ? null : (state.outcome ?? "ANSWERED"),
    durationSeconds: state.durationSeconds ?? null,
    voicemailLeft: state.voicemailLeft === true,
    integrationLogId: logId,
  };
}

/** When the call started: the provider's time when it is a real one, else now. */
export function startOf(state: CallState, now: Date): Date {
  const at = state.startedAt ? new Date(state.startedAt) : null;
  // A provider clock far from ours is not trusted: the timeline orders by this.
  if (!at || Number.isNaN(at.getTime()) || Math.abs(at.getTime() - now.getTime()) > 3_600_000) {
    return now;
  }
  return at;
}

/** The logged text with the rep's note under the outcome line. */
export function withNote(summary: string, note: string | undefined): string {
  const text = note?.trim();
  return text ? `${summary}\n${text}` : summary;
}

/** The task a rep most likely wants next, to start the form with. */
export function suggestedTask(outcome: CallOutcome | null, name: string): string {
  return outcome === "ANSWERED" || outcome === null
    ? `Follow up with ${name}`
    : `Call ${name} again`;
}

/** Whether a call that did not reach the person may leave the saved message. */
export function canLeaveVoicemail(supported: boolean, message: string | null | undefined): boolean {
  return supported && !!message?.trim();
}

/** The next person to call after `key`: skips the blocked, null at the end. */
export function nextInList(
  items: readonly CallListItem[],
  key: string | null,
): CallListItem | null {
  const from = key === null ? 0 : items.findIndex((i) => i.key === key) + 1;
  if (key !== null && from === 0) return null;
  return items.slice(from).find((i) => !i.blocked) ?? null;
}

/** "3 of 12": where `key` is among the people who can be called. */
export function listProgress(
  items: readonly CallListItem[],
  key: string,
): { position: number; total: number } {
  const callable = items.filter((i) => !i.blocked);
  return { position: callable.findIndex((i) => i.key === key) + 1, total: callable.length };
}

/** One number is called once in a list: the first entry for a number wins. */
export function dedupeByPhone(items: readonly CallListItem[]): CallListItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const digits = i.phone.replace(/\D/g, "");
    if (seen.has(digits)) return false;
    seen.add(digits);
    return true;
  });
}
