"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Plus, X } from "lucide-react";

import { BrutusAvatar, type BrutusState } from "@/components/brutus/brutus-avatar";
import { cn } from "@/lib/utils";

const PROMPTS = ["Which deals need attention?", "Summarise this stage", "Why is this deal Bronze?"];

type Turn = { id: number; from: "you" | "brutus"; text: string };

/** What Brutus says until the chat ticket wires it to real answers. */
const NOT_YET =
  "I can't answer questions here yet. Ask me again once chat is switched on; until then the Focus List and the score explanations show what I can tell you.";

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
        "bg-shell/80 text-ink ring-signal fixed right-4 bottom-4 z-30 flex items-center gap-2 rounded-full p-1 text-sm font-semibold shadow-lg ring-2 backdrop-blur-lg transition-[opacity,transform] duration-300 md:right-7 md:bottom-7 md:pr-4",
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

  async function ask(question: string) {
    const q = question.trim();
    if (!q || step !== null) return;
    setDraft("");
    setTurns((t) => [...t, { id: ++idRef.current, from: "you", text: q }]);
    for (let i = 0; i < STEPS.length; i++) {
      setStep(i);
      await new Promise((r) => setTimeout(r, 600));
    }
    setStep(null);
    setTurns((t) => [...t, { id: ++idRef.current, from: "brutus", text: NOT_YET }]);
  }

  const working = step !== null;
  const empty = turns.length === 0;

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
              I can look up accounts, deals, scores, contracts and engagement, and draft your next
              step.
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
                <li
                  key={t.id}
                  className="max-w-[92%] self-start rounded-[18px] rounded-bl-md bg-[#141412] px-4 py-3 text-[#f4f3ee] dark:bg-[#22221f]"
                >
                  {t.text}
                </li>
              ),
            )}
          </ul>
        )}
      </div>

      <div className="px-3.5 pb-3.5">
        {empty && !working && (
          <div className="mb-2.5 flex flex-wrap justify-center gap-1.5">
            {PROMPTS.map((p) => (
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
