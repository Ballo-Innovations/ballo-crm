"use client";

// The setup chat (option J, "Just talk"): Brutus asks what you do, who you serve and your
// website, and the workspace on the left builds as you answer. Any change can be typed at any
// time; every turn is saved, so a reload resumes.

import { ArrowUp } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, useTransition } from "react";

import { BrutusAvatar } from "@/components/brutus/brutus-avatar";
import { notify } from "@/components/feedback/notify";
import { HOME_PATH } from "@/lib/auth-routes";
import { cn } from "@/lib/utils";
import { chatTurnAction, finishChatAction } from "@/modules/onboarding/actions";
import {
  MAX_TURN_TEXT,
  previewOf,
  type ChatState,
  type Preview,
} from "@/modules/onboarding/chat-service";

import s from "./setup-chat.module.css";

type Flash = "nav" | "stages" | "groups" | "offer" | null;

/** What changed between two previews, for the animation. */
function changed(a: Preview, b: Preview): Flash {
  if (a.ready !== b.ready) return "nav";
  if (a.nav.some((n, i) => n.now !== b.nav[i]?.now)) return "nav";
  if (a.stages.join("|") !== b.stages.join("|") || a.won !== b.won) return "stages";
  if ((a.groups ?? []).join("|") !== (b.groups ?? []).join("|")) return "groups";
  if ((a.products ?? []).join("|") !== (b.products ?? []).join("|")) return "offer";
  return null;
}

/** `**x**` as bold; everything else as plain text. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(\*\*[^*]+\*\*)/g)
        .map((part, i) =>
          part.startsWith("**") && part.endsWith("**") ? (
            <strong key={i}>{part.slice(2, -2)}</strong>
          ) : (
            <Fragment key={i}>{part}</Fragment>
          ),
        )}
    </>
  );
}

function PreviewApp({
  p,
  prev,
  flash,
  company,
}: {
  p: Preview;
  prev: Preview | null;
  flash: Flash;
  company: string;
}) {
  const navAnim = flash === "nav";
  return (
    <div className={s.app}>
      <aside className={s.side} aria-label="Menu">
        <div className={s.ws}>
          <span className={s.wm} aria-hidden>
            {company.charAt(0).toUpperCase()}
          </span>
          <span>{company}</span>
        </div>
        {p.ready ? (
          p.nav.map((n, i) => {
            const was = prev?.ready ? (prev.nav[i]?.now ?? null) : n.base;
            if (n.now === null) {
              return navAnim && was !== null ? (
                <div
                  key={n.href}
                  className={cn(s.nav, s.gone)}
                  style={{ animationDelay: `${200 + i * 140}ms` }}
                >
                  <span>{was}</span>
                </div>
              ) : null;
            }
            const swap = navAnim && was !== null && was !== n.now;
            return (
              <div
                key={n.href}
                className={cn(s.nav, i === 0 && s.on, navAnim && s.rise)}
                style={{ animationDelay: `${i * 90}ms` }}
              >
                {swap ? (
                  <>
                    <span className={s.was} style={{ animationDelay: `${300 + i * 140}ms` }}>
                      {was}
                    </span>
                    <span className={s.now} style={{ animationDelay: `${300 + i * 140}ms` }}>
                      {n.now}
                    </span>
                  </>
                ) : (
                  <span>{n.now}</span>
                )}
              </div>
            );
          })
        ) : (
          <>
            <div className={cn(s.nav, s.on)}>
              <span>Dashboard</span>
            </div>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className={s.sk} />
            ))}
          </>
        )}
      </aside>
      <div className={s.main}>
        <div>
          <p className={s.k}>{p.ready ? p.pipeline : "Setting up"}</p>
          <p className={cn(s.h, flash === "stages" && s.rise)}>
            {p.ready ? `${p.dealMany} board` : "Your workspace"}
          </p>
        </div>
        <div className={s.kpis}>
          {p.ready
            ? p.kpis.map((k, i) => (
                <div
                  key={`${k}${i}`}
                  className={cn(s.kpi, navAnim && cn(s.rise, s.flash))}
                  style={{ animationDelay: `${i * 120}ms` }}
                >
                  <small>{k}</small>
                  <b>0</b>
                </div>
              ))
            : [0, 1, 2].map((i) => (
                <div key={i} className={s.kpi}>
                  <div className={s.sk2} style={{ height: 34, margin: 0 }} />
                </div>
              ))}
        </div>
        <div className={s.board}>
          {p.ready
            ? [...p.stages.map((x) => [x, false] as const), [p.won, true] as const].map(
                ([name, end], i) => (
                  <div
                    key={`${name}${i}`}
                    className={cn(s.col, end && s.end, (flash === "stages" || navAnim) && s.drop)}
                    style={{ animationDelay: `${i * 130}ms` }}
                  >
                    <b>
                      <span>{name}</span>
                      <em>0</em>
                    </b>
                    {i === 0 ? (
                      <div className={s.empty}>
                        Your first {p.dealOne.toLowerCase()} starts here
                      </div>
                    ) : null}
                  </div>
                ),
              )
            : [0, 1, 2, 3].map((i) => (
                <div key={i} className={s.col}>
                  <div className={s.sk2} />
                  <div className={s.sk2} />
                </div>
              ))}
        </div>
        {p.groups ? (
          <div>
            <p className={s.k}>Who you serve</p>
            <div className={s.pills}>
              {p.groups.length ? (
                p.groups.map((g, i) => (
                  <span
                    key={g}
                    className={cn(s.pill, flash === "groups" && cn(s.rise, s.flash))}
                    style={{ animationDelay: `${i * 110}ms` }}
                  >
                    {g}
                  </span>
                ))
              ) : (
                <span className={s.empty}>Add them later in Settings</span>
              )}
            </div>
          </div>
        ) : null}
        {p.products ? (
          <div>
            <p className={s.k}>{p.productMany}</p>
            <div className={s.pills}>
              {p.products.map((g, i) => (
                <span
                  key={g}
                  className={cn(s.pill, flash === "offer" && cn(s.rise, s.flash))}
                  style={{ animationDelay: `${i * 110}ms` }}
                >
                  {g}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type TurnResult = { ok: true; data: ChatState } | { ok: false; error: { message: string } };
type FinishResult = { ok: true } | { ok: false; error: { message: string } } | null | undefined;

/**
 * In the sign-up flow it is the whole page and works on the session's organisation. The sidebar's
 * "New workspace" dialog embeds it instead (`embedded`), with its own turn and finish (for the
 * new organisation, not the session's), its own "Finish later" and the step for its step bar.
 */
export function SetupChat({
  initial,
  company,
  embedded = false,
  turn = (input) => chatTurnAction(input),
  finish = () => finishChatAction(),
  onLater,
  onStep,
}: {
  initial: ChatState;
  company: string;
  embedded?: boolean;
  turn?: (input: { text: string }) => Promise<TurnResult>;
  finish?: () => Promise<FinishResult>;
  onLater?: () => void;
  onStep?: (step: number, done: boolean) => void;
}) {
  const [state, setState] = useState(initial);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [text, setText] = useState("");
  // Pills picked together before sending (kind "pick"); cleared on every send.
  const [picked, setPicked] = useState<string[]>([]);
  // What Brutus is doing while a turn runs: it can take a while when it drafts or reads a site.
  const [working, setWorking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, startTurn] = useTransition();
  const [entering, startEnter] = useTransition();
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const preview = previewOf(state);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [state.messages.length, busy]);
  useEffect(() => {
    const bottom = () => log.current?.scrollTo({ top: log.current.scrollHeight });
    window.addEventListener("resize", bottom);
    return () => window.removeEventListener("resize", bottom);
  }, []);
  useEffect(() => {
    if (!busy) box.current?.focus({ preventScroll: true });
  }, [busy]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash, state]);

  function send(raw: string) {
    const said = raw.trim();
    if (!said || busy || entering) return;
    setError(null);
    setText("");
    setPicked([]);
    setWorking(
      state.step === 0
        ? "Reading what you told me and drafting your workspace"
        : /\.[a-z]{2,}(\/|$|\s)/i.test(said) && !/\s/.test(said.trim())
          ? "Reading your website"
          : "Working on that",
    );
    // Shown at once; the reply replaces it.
    setState((st) => ({ ...st, messages: [...st.messages, { who: "u", text: said }] }));
    startTurn(async () => {
      const res = await turn({ text: said });
      if (!res.ok) {
        setState((st) => ({ ...st, messages: st.messages.slice(0, -1) }));
        setText(said);
        setError(res.error.message);
        return;
      }
      const before = previewOf(state);
      setPrev(before);
      setFlash(changed(before, previewOf(res.data)));
      setState(res.data);
    });
  }

  function enter() {
    setError(null);
    startEnter(async () => {
      const res = await finish();
      if (res && !res.ok) {
        setError(res.error.message);
        notify.error(res.error.message);
      }
    });
  }

  let lastB = -1;
  state.messages.forEach((m, i) => {
    if (m.who === "b") lastB = i;
  });
  const answers = state.suggestions.filter((x) => x.kind !== "adjust");
  const adjusts = state.suggestions.filter((x) => x.kind === "adjust");
  const done = state.step === 3 && !state.pending;
  useEffect(() => {
    onStep?.(state.step, done);
  }, [onStep, state.step, done]);
  const placeholder =
    state.pending === "rename"
      ? `e.g. ${state.stages[1] ?? state.stages[0] ?? "Stage"} to Open day`
      : state.pending
        ? "Type your answer..."
        : [
            "Tell Brutus what you do...",
            "Type who you work with...",
            state.ai ? "Your website, or a change..." : "Your website address...",
            state.ai ? "Tell Brutus what to change..." : "Ask for a change, e.g. rename a stage",
          ][state.step];

  return (
    <div className={cn(s.page, embedded && s.embedded)}>
      <section className={s.stage} aria-label="Your workspace, being built" aria-hidden>
        <div className={cn(s.tilt, done && !busy && s.flat)}>
          <PreviewApp p={preview} prev={prev} flash={flash} company={company} />
        </div>
      </section>

      <section className={s.island} aria-label="Brutus">
        <header className={s.head}>
          <BrutusAvatar size={34} state={busy ? "thinking" : entering ? "typing" : "idle"} />
          <h1>Brutus</h1>
          <span className={s.badge}>Setup</span>
          {onLater ? (
            <button
              type="button"
              onClick={onLater}
              className={cn(s.later, "ml-auto")}
              title="Your answers are saved. Open this workspace from the sidebar to carry on."
            >
              Finish later
            </button>
          ) : (
            <Link
              href={HOME_PATH}
              // Not prefetched: a copy fetched before the latest answer would show the dock's
              // checklist one step behind.
              prefetch={false}
              className={cn(s.later, "ml-auto")}
              title="Your answers are saved. Carry on from Brutus in the app."
            >
              Finish later
            </Link>
          )}
        </header>
        <div className={s.body}>
          <div className={s.log} ref={log} aria-live="polite" aria-busy={busy}>
            {state.messages.map((m, i) =>
              m.who === "u" ? (
                <p key={i} className={s.u}>
                  <span className="sr-only">You: </span>
                  {m.text}
                </p>
              ) : (
                <div key={i} className={cn(s.msg, i < lastB && s.old)}>
                  <p className={s.b}>
                    <Rich text={m.text} />
                  </p>
                  {m.sum ? <p className={s.sum}>{m.sum}</p> : null}
                  {m.ask &&
                  !state.messages.slice(i + 1).some((n) => n.who === "b" && n.ask === m.ask) ? (
                    <p className={s.b}>
                      <Rich text={m.ask} />
                    </p>
                  ) : null}
                </div>
              ),
            )}
            {busy ? (
              <p className={s.working}>
                <span>{working || "Working on that"}</span>
                <span className={s.dots} aria-hidden>
                  ···
                </span>
              </p>
            ) : (
              <>
                {answers.length ? (
                  <div className={s.tags} role="group" aria-label="Answers">
                    {answers.map((x) => (
                      <button
                        key={x.label}
                        type="button"
                        className={s.tag}
                        aria-pressed={x.kind === "pick" ? picked.includes(x.say) : undefined}
                        onClick={() => {
                          if (x.kind === "pick") {
                            setPicked((p) =>
                              p.includes(x.say) ? p.filter((y) => y !== x.say) : [...p, x.say],
                            );
                          } else if (x.kind === "fill") {
                            setText(x.say);
                            box.current?.focus();
                          } else send(x.say);
                        }}
                      >
                        {x.label}
                      </button>
                    ))}
                    {picked.length ? (
                      <button
                        type="button"
                        className={s.tagSend}
                        onClick={() => send(picked.join(", "))}
                      >
                        Add {picked.length === 1 ? "this" : `these ${picked.length}`} →
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {adjusts.length ? (
                  <div className={s.adjrow} role="group" aria-label="Or change">
                    <span>Or change:</span>
                    {adjusts.map((x) => (
                      <button key={x.label} type="button" onClick={() => send(x.say)}>
                        {x.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
          {error ? (
            <p className={s.error} role="alert">
              {error}
            </p>
          ) : null}
          {done && !busy ? (
            <button type="button" className={s.enter} onClick={enter} disabled={entering}>
              {entering ? "Setting up..." : `Enter ${company} →`}
            </button>
          ) : null}
          <form
            className={s.jin}
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
          >
            <label htmlFor="setup-say" className="sr-only">
              Reply to Brutus
            </label>
            <input
              id="setup-say"
              ref={box}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={placeholder}
              autoComplete="off"
              maxLength={MAX_TURN_TEXT}
              disabled={busy || entering}
            />
            <button
              type="submit"
              className={s.send}
              aria-label="Send"
              disabled={busy || entering || !text.trim()}
            >
              <ArrowUp className="size-[18px]" strokeWidth={2.4} />
            </button>
          </form>
          <p className={s.note}>Nothing is set up until you enter. You can change it all later.</p>
        </div>
      </section>
    </div>
  );
}
