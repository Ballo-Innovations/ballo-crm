"use client";

import { BRUTUS_ASK } from "./ask-event";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowUp, Check, ChevronRight, Plus, X } from "lucide-react";

import { BrutusAvatar, type BrutusState } from "@/components/brutus/brutus-avatar";
import { SetupChecklistView } from "@/components/brutus/setup-checklist";
import { cn } from "@/lib/utils";
import { askAgentAction, confirmAgentWriteAction } from "@/modules/agent/actions";
import type { Proposal } from "@/modules/agent/types";
import type { AnswerLink } from "@/modules/assistant/types";
import type { SetupChecklist } from "@/modules/onboarding/chat-service";

/** The starter questions, fitted to what is open: a deal, an account, or neither. */
function startersFor(path: string, openId: string | null): string[] {
  if (openId && openId !== "new" && path.startsWith("/pipeline")) {
    return [
      "Why does this deal have its grade?",
      "Tell me about this account",
      "Which deals need attention?",
    ];
  }
  if (openId && path.startsWith("/accounts")) {
    return [
      "Summarise this account",
      "Why does this deal have its grade?",
      "Which deals need attention?",
    ];
  }
  return [
    "Which deals need attention?",
    "Summarise my pipeline",
    "Which contracts are up for renewal?",
  ];
}

/** Where a proposed change stands: waiting for the user, running, made, cancelled or refused. */
type ProposalState = "pending" | "running" | "done" | "cancelled" | "failed" | "edited";

type Turn = {
  id: number;
  from: "you" | "brutus";
  text: string;
  links?: AnswerLink[];
  followUps?: string[];
  failed?: boolean;
  /** What Brutus looked up on the way ("Looking up your pipeline"). */
  activity?: string[];
  proposal?: Proposal & { state: ProposalState; outcome?: string };
};

/** The turns Brutus is sent as memory: the words, not the cards. */
const MEMORY = 12;
function historyOf(turns: Turn[]) {
  return turns
    .filter((t) => !t.failed)
    .slice(-MEMORY)
    .map((t) => ({
      role: t.from === "you" ? ("user" as const) : ("assistant" as const),
      content: [
        t.text,
        t.proposal ? `Proposed: ${t.proposal.summary} (${t.proposal.state})` : "",
        t.proposal?.outcome ?? "",
      ]
        .filter(Boolean)
        .join(" "),
    }));
}

/** What Brutus says when the answer could not be fetched (offline, server error). */
const FAILED = "I could not reach your records just now. Check your connection and ask again.";
const CONFIRM_FAILED = "That change did not go through. Nothing was changed. Try again.";

/** The status line under the small avatar while a reply is being prepared. */
const STEPS: Array<[BrutusState, string]> = [
  ["thinking", "Thinking…"],
  ["searching", "Reading your records…"],
  ["typing", "Writing the answer…"],
];

const DESKTOP = "(min-width: 768px)";
const onWidthChange = (cb: () => void) => {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
/**
 * True on desktop, false on phones, null while rendering on the server. Only one launcher is
 * mounted at a time, so a hidden one never runs its WebGL avatar in the background.
 */
function useDesktop(): boolean | null {
  return useSyncExternalStore(
    onWidthChange,
    () => window.matchMedia(DESKTOP).matches,
    () => null,
  );
}

/**
 * Opens Brutus from anywhere inside AppShell, which provides it. Null outside the app shell
 * (the /kit showcase, the marketing site), where there is no Brutus to open.
 */
export const BrutusOpener = createContext<(() => void) | null>(null);

/**
 * Phones: an open record fills the screen and covers the top-bar button, so the record's header
 * carries its own. Brutus opens over the record and answers about it ("this deal").
 * Renders nothing on desktop (Brutus docks beside the record there) or outside the app shell.
 */
export function BrutusRecordButton() {
  const open = useContext(BrutusOpener);
  if (useDesktop() !== false || !open) return null;
  return (
    <button
      type="button"
      onClick={open}
      aria-label="Ask Brutus about this record"
      aria-controls="brutus"
      className="bg-soft ring-signal grid size-9 shrink-0 place-items-center rounded-full ring-2"
    >
      <BrutusAvatar size={28} />
    </button>
  );
}

/**
 * Brutus floats in the bottom-right corner of every screen as the avatar alone, so it covers as
 * little as possible. On hover or keyboard focus it grows to the left into the "Ask Brutus ⌘J"
 * pill. Hidden while Brutus is open. Pages leave room at the bottom (AppShell's main) so a list
 * can scroll clear of it.
 */
export function BrutusFloatingButton({
  open,
  onOpen,
  setupUnfinished = false,
}: {
  open: boolean;
  onOpen: () => void;
  /** D2: an orange dot while the admin's workspace setup is unfinished. */
  setupUnfinished?: boolean;
}) {
  const desktop = useDesktop();
  if (desktop === null || open) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={setupUnfinished ? "Ask Brutus (setup not finished)" : "Ask Brutus"}
      aria-expanded={open}
      aria-controls="brutus"
      className="group bg-card ring-signal hover:bg-soft focus-visible:bg-soft fixed right-4 bottom-4 z-40 flex h-11 items-center rounded-full px-[5px] text-sm font-semibold whitespace-nowrap shadow-lg ring-2 md:right-6 md:bottom-6 [body[data-modal=open]_&]:hidden"
    >
      <BrutusAvatar size={34} />
      {setupUnfinished && (
        <span
          aria-hidden
          className="ring-main absolute -top-0.5 -right-0.5 size-3 rounded-full bg-[#ff7a45] ring-[3px]"
        />
      )}
      {desktop && (
        <span className="flex max-w-0 items-center gap-2 overflow-hidden opacity-0 transition-[max-width,opacity,padding] duration-200 group-hover:max-w-48 group-hover:pr-3 group-hover:pl-2 group-hover:opacity-100 group-focus-visible:max-w-48 group-focus-visible:pr-3 group-focus-visible:pl-2 group-focus-visible:opacity-100 motion-reduce:transition-none">
          <span>Ask Brutus</span>
          <kbd className="text-mute font-sans text-xs">⌘J</kbd>
        </span>
      )}
    </button>
  );
}

export function BrutusIsland({
  open,
  onClose,
  setup = null,
  company = "",
}: {
  open: boolean;
  onClose: () => void;
  /** D2: the admin's unfinished setup; shown first each time Brutus opens. */
  setup?: SetupChecklist | null;
  company?: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [showSetup, setShowSetup] = useState(setup !== null);
  const hasSetup = setup !== null;
  useEffect(() => {
    if (open) setShowSetup(hasSetup);
  }, [open, hasSetup]);
  const [draft, setDraft] = useState("");
  const [step, setStep] = useState<number | null>(null);
  const idRef = useRef(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [turns, step]);

  const askRef = useRef<(q: string) => void>(() => {});
  useEffect(() => {
    const onAsk = (e: Event) => askRef.current((e as CustomEvent<string>).detail);
    window.addEventListener(BRUTUS_ASK, onAsk);
    return () => window.removeEventListener(BRUTUS_ASK, onAsk);
  }, []);

  const desktop = useDesktop();
  const pathname = usePathname();
  const openId = useSearchParams().get("open");
  const router = useRouter();

  useEffect(() => {
    askRef.current = (q) => void ask(q);
  });
  async function ask(question: string) {
    const q = question.trim();
    if (!q || step !== null) return;
    setShowSetup(false);
    setDraft("");
    const history = historyOf(turns);
    setTurns((t) => [...t, { id: ++idRef.current, from: "you", text: q }]);
    // The status line walks its steps while the answer is fetched, and stays on the last.
    setStep(0);
    const timers = STEPS.slice(1).map((_, i) => setTimeout(() => setStep(i + 1), 700 * (i + 1)));
    let reply: Omit<Turn, "id" | "from">;
    try {
      const res = await askAgentAction({ message: q, path: pathname, openId, history });
      reply = res.ok
        ? {
            text: res.data.text,
            links: res.data.links,
            followUps: res.data.followUps,
            activity: res.data.activity,
            ...(res.data.proposal
              ? { proposal: { ...res.data.proposal, state: "pending" as const } }
              : {}),
          }
        : { text: res.error.message || FAILED, failed: true };
    } catch {
      reply = { text: FAILED, failed: true };
    }
    timers.forEach(clearTimeout);
    setStep(null);
    setTurns((t) => [...t, { id: ++idRef.current, from: "brutus", ...reply }]);
  }

  function setProposal(
    id: number,
    patch: Partial<NonNullable<Turn["proposal"]>>,
    extra: Partial<Turn> = {},
  ) {
    setTurns((all) =>
      all.map((t) =>
        t.id === id && t.proposal ? { ...t, ...extra, proposal: { ...t.proposal, ...patch } } : t,
      ),
    );
  }

  /** Runs the change only now, on the user's tap; then the page reloads its data to show it. */
  async function confirm(turn: Turn) {
    if (!turn.proposal || turn.proposal.state !== "pending") return;
    setProposal(turn.id, { state: "running" });
    try {
      const res = await confirmAgentWriteAction({ token: turn.proposal.token });
      if (res.ok) {
        setProposal(turn.id, { state: "done", outcome: res.data.text }, { links: res.data.links });
        router.refresh();
      } else {
        setProposal(turn.id, { state: "failed", outcome: res.error.message || CONFIRM_FAILED });
      }
    } catch {
      setProposal(turn.id, { state: "failed", outcome: CONFIRM_FAILED });
    }
  }

  const working = step !== null;
  const checklist = showSetup && setup !== null;
  const empty = turns.length === 0;
  const last = turns.at(-1);
  const chips = empty
    ? startersFor(pathname, openId)
    : last?.from === "brutus"
      ? (last.followUps ?? [])
      : [];

  return (
    <section
      id="brutus"
      aria-label="Brutus"
      aria-hidden={!open}
      inert={!open}
      className={cn(
        // Light: white with a lime wash at the top. Dark: ink.
        "text-ink flex h-full flex-col overflow-hidden rounded-t-[28px] bg-[linear-gradient(180deg,#eef9cf_0,var(--shell)_260px)] shadow-[0_-20px_60px_rgb(0_0_0/0.18)] md:rounded-[28px] md:shadow-none md:ring-1 md:ring-[var(--line)]",
        "dark:bg-[#0e0e0c] dark:bg-none dark:md:ring-[var(--line)]",
      )}
    >
      <header className="flex items-center gap-2 py-3 pr-3 pl-5">
        <h2 className="text-base font-bold">Brutus</h2>
        <span className="bg-signal text-signal-fg rounded-full px-2 py-px text-xs font-bold">
          {checklist ? "Setup" : "Beta"}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="New chat"
          onClick={() => setTurns([])}
          disabled={working}
          hidden={checklist}
          className="text-mute hover:text-ink hover:bg-soft grid size-9 place-items-center rounded-full transition-colors disabled:opacity-40"
        >
          <Plus className="size-[17px]" />
        </button>
        <button
          type="button"
          aria-label="Close Brutus"
          onClick={onClose}
          className="text-mute hover:text-ink hover:bg-soft grid size-9 place-items-center rounded-full transition-colors"
        >
          <X className="size-[17px]" />
        </button>
      </header>

      <div
        ref={bodyRef}
        aria-live="polite"
        className="flex min-h-0 flex-1 [scrollbar-width:none] flex-col overflow-y-auto px-5 pt-1 pb-3"
      >
        {checklist ? (
          <SetupChecklistView company={company} setup={setup} onChat={() => setShowSetup(false)} />
        ) : empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 pb-6 text-center">
            {open && <BrutusAvatar size={112} shadow />}
            <h3 className="mt-4 text-[17px] font-bold">Ask Brutus</h3>
            <p className="text-mute max-w-[280px] text-sm leading-relaxed">
              Ask about your deals, accounts and renewals, or ask me to make a change. I always
              check with you before I change anything.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-4 text-sm leading-relaxed">
            {turns.map((t) =>
              t.from === "you" ? (
                <li
                  key={t.id}
                  className="bg-signal text-signal-fg max-w-[85%] self-end rounded-[18px] rounded-br-md px-3.5 py-2"
                >
                  {t.text}
                </li>
              ) : (
                <li key={t.id} className="flex max-w-[92%] flex-col gap-2 self-start">
                  {t.activity && t.activity.length > 0 && (
                    <ul aria-label="What Brutus checked" className="flex flex-wrap gap-1">
                      {[...new Set(t.activity)].map((a) => (
                        <li
                          key={a}
                          className="text-mute ring-line rounded-full px-2 py-0.5 text-xs ring-1 ring-inset"
                        >
                          {a}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p
                    className={cn(
                      "rounded-[18px] rounded-bl-md bg-[#141412] px-4 py-3 whitespace-pre-line text-[#f4f3ee] dark:bg-[#22221f]",
                      t.failed && "ring-2 ring-[var(--line)]",
                    )}
                  >
                    {t.text}
                  </p>
                  {t.proposal && (
                    <ConfirmCard
                      proposal={t.proposal}
                      onConfirm={() => void confirm(t)}
                      onCancel={() => setProposal(t.id, { state: "cancelled" })}
                      onEdit={(href) => {
                        // E5-13: nothing is saved; the form opens with the proposed values.
                        setProposal(t.id, {
                          state: "edited",
                          outcome: "Opened in the form. Check it there and tap Save.",
                        });
                        router.push(href);
                        if (desktop === false) onClose();
                      }}
                    />
                  )}
                  {t.links && t.links.length > 0 && (
                    <ul aria-label="Records" className="flex flex-col gap-1.5">
                      {t.links.map((l) => (
                        <li key={l.href + l.label}>
                          <Link
                            href={l.href}
                            scroll={false}
                            // Phones: the sheet would cover the record it opens.
                            onClick={() => desktop === false && onClose()}
                            className="bg-card ring-line hover:ring-ink focus-visible:ring-ink flex items-center gap-2 rounded-2xl px-3 py-2 ring-1 transition-shadow outline-none ring-inset focus-visible:ring-2"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold">{l.label}</span>
                              <span className="text-mute block text-xs leading-snug">
                                {l.detail}
                              </span>
                            </span>
                            <ChevronRight aria-hidden className="text-mute size-4 shrink-0" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ),
            )}
          </ul>
        )}
      </div>

      <div className="px-3.5 pb-3.5" hidden={checklist}>
        {!working && chips.length > 0 && (
          <div
            className={cn(
              "mb-2.5 flex flex-wrap gap-1.5",
              empty ? "justify-center" : "justify-start",
            )}
          >
            {chips.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => void ask(p)}
                className="bg-shell ring-line hover:bg-signal hover:text-signal-fg rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition-colors ring-inset dark:bg-[#1a1a17]"
              >
                {p}
              </button>
            ))}
          </div>
        )}
        {working && (
          <div
            role="status"
            className="text-mute flex items-center gap-2.5 px-1.5 pb-2 text-[13.5px]"
          >
            <BrutusAvatar size={30} state={STEPS[step][0]} />
            {STEPS[step][1]}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
          className="bg-main ring-line focus-within:ring-signal flex items-center gap-2 rounded-[22px] py-1.5 pr-1.5 pl-4 ring-1 ring-inset focus-within:ring-2 dark:bg-[#1a1a17]"
        >
          <label htmlFor="brutus-ask" className="sr-only">
            Ask Brutus
          </label>
          <input
            id="brutus-ask"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask Brutus about this page…"
            autoComplete="off"
            className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={!draft.trim() || working}
            className="bg-signal text-signal-fg grid size-9 shrink-0 place-items-center rounded-full disabled:opacity-40"
          >
            <ArrowUp className="size-4" strokeWidth={2.4} />
          </button>
        </form>
        <p className="text-mute mt-2 text-center text-xs">
          Answers come from your BalloCRM records. Changes need your OK.
        </p>
      </div>
    </section>
  );
}

/** A change Brutus proposed: what will change, and Confirm or Cancel. Nothing runs until Confirm. */
function ConfirmCard({
  proposal,
  onConfirm,
  onCancel,
  onEdit,
}: {
  proposal: NonNullable<Turn["proposal"]>;
  onConfirm: () => void;
  onCancel: () => void;
  onEdit: (href: string) => void;
}) {
  const { state } = proposal;
  return (
    <div
      role="group"
      aria-label="Proposed change"
      className="bg-card ring-line flex flex-col gap-2.5 rounded-2xl px-3.5 py-3 ring-1 ring-inset"
    >
      <p className="text-mute text-xs font-semibold tracking-wide uppercase">
        {state === "done"
          ? "Done"
          : state === "cancelled"
            ? "Cancelled"
            : state === "failed"
              ? "Not changed"
              : state === "edited"
                ? "Moved to the form"
                : "Confirm this change"}
      </p>
      <p className={cn("font-semibold", state === "cancelled" && "text-mute line-through")}>
        {proposal.summary}
      </p>
      {proposal.outcome && (
        <p
          role="status"
          className={cn("text-[13px]", state === "failed" ? "text-ink" : "text-mute")}
        >
          {proposal.outcome}
        </p>
      )}
      {(state === "pending" || state === "running") && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={state === "running"}
            aria-busy={state === "running"}
            className="bg-signal text-signal-fg focus-visible:ring-ink inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-semibold outline-none focus-visible:ring-2 disabled:opacity-60"
          >
            <Check aria-hidden className="size-3.5" strokeWidth={2.6} />
            {state === "running" ? "Working…" : "Confirm"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={state === "running"}
            className="ring-line hover:bg-soft focus-visible:ring-ink rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 outline-none ring-inset focus-visible:ring-2 disabled:opacity-60"
          >
            Cancel
          </button>
          {proposal.formHref && (
            <button
              type="button"
              onClick={() => onEdit(proposal.formHref!)}
              disabled={state === "running"}
              className="hover:bg-soft focus-visible:ring-ink rounded-full px-3 py-1.5 text-[13px] font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-2 disabled:opacity-60"
            >
              Edit in form
            </button>
          )}
        </div>
      )}
    </div>
  );
}
