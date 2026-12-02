"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowUp, ChevronRight, Plus, X } from "lucide-react";

import { BrutusAvatar, type BrutusState } from "@/components/brutus/brutus-avatar";
import { cn } from "@/lib/utils";
import { askBrutusAction } from "@/modules/assistant/actions";
import type { AnswerLink } from "@/modules/assistant/types";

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

type Turn = {
  id: number;
  from: "you" | "brutus";
  text: string;
  links?: AnswerLink[];
  followUps?: string[];
  failed?: boolean;
};

/** What Brutus says when the answer could not be fetched (offline, server error). */
const FAILED = "I could not reach your records just now. Check your connection and ask again.";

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

/** The desktop ⌘J launcher and the Brutus island. Rendered by AppShell; `open` is owned there. */
export function BrutusLauncher({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  if (useDesktop() !== true) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Ask Brutus"
      aria-expanded={open}
      aria-controls="brutus"
      className={cn(
        "bg-shell/80 text-ink ring-signal fixed right-4 bottom-4 z-30 flex items-center gap-2 rounded-full p-1 text-sm font-semibold shadow-lg ring-2 backdrop-blur-lg transition-[opacity,transform] duration-300 md:right-7 md:bottom-7 md:pr-4 xl:z-50",
        open && "pointer-events-none translate-y-2 opacity-0",
      )}
    >
      <BrutusAvatar size={38} />
      <span>Ask Brutus</span>
      <kbd className="text-mute font-sans text-[11px]">⌘J</kbd>
    </button>
  );
}

/** Phones: Brutus lives in the top bar so it never covers page controls. */
export function BrutusTopBarButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  if (useDesktop() !== false) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Ask Brutus"
      aria-expanded={open}
      aria-controls="brutus"
      className="bg-card ring-signal grid size-11 place-items-center rounded-full ring-2"
    >
      <BrutusAvatar size={34} />
    </button>
  );
}

export function BrutusIsland({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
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

  const desktop = useDesktop();
  const pathname = usePathname();
  const openId = useSearchParams().get("open");

  async function ask(question: string) {
    const q = question.trim();
    if (!q || step !== null) return;
    setDraft("");
    setTurns((t) => [...t, { id: ++idRef.current, from: "you", text: q }]);
    // The status line walks its steps while the answer is fetched, and stays on the last.
    setStep(0);
    const timers = STEPS.slice(1).map((_, i) => setTimeout(() => setStep(i + 1), 500 * (i + 1)));
    let reply: Omit<Turn, "id" | "from">;
    try {
      const res = await askBrutusAction({ question: q, path: pathname, openId });
      reply = res.ok ? res.data : { text: res.error.message || FAILED, failed: true };
    } catch {
      reply = { text: FAILED, failed: true };
    }
    timers.forEach(clearTimeout);
    setStep(null);
    setTurns((t) => [...t, { id: ++idRef.current, from: "brutus", ...reply }]);
  }

  const working = step !== null;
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
        <span className="bg-signal text-signal-fg rounded-full px-2 py-px text-[11px] font-bold">
          Beta
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="New chat"
          onClick={() => setTurns([])}
          disabled={working}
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
        {empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 pb-6 text-center">
            {open && <BrutusAvatar size={112} shadow />}
            <h3 className="mt-4 text-[17px] font-bold">Ask Brutus</h3>
            <p className="text-mute max-w-[270px] text-sm leading-relaxed">
              I can tell you which deals to work first, explain a deal&apos;s grade, and sum up your
              pipeline, an account or upcoming renewals.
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
                  <p
                    className={cn(
                      "rounded-[18px] rounded-bl-md bg-[#141412] px-4 py-3 whitespace-pre-line text-[#f4f3ee] dark:bg-[#22221f]",
                      t.failed && "ring-2 ring-[var(--line)]",
                    )}
                  >
                    {t.text}
                  </p>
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
                              <span className="text-mute block text-[12.5px] leading-snug">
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

      <div className="px-3.5 pb-3.5">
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
                className="bg-shell ring-line hover:bg-signal hover:text-signal-fg rounded-full px-3 py-1.5 text-[12.5px] font-semibold ring-1 transition-colors ring-inset dark:bg-[#1a1a17]"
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
        <p className="text-mute mt-2 text-center text-[11.5px]">
          Answers come from your BalloCRM records.
        </p>
      </div>
    </section>
  );
}
