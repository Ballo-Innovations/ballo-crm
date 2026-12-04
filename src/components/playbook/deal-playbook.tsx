"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, MessageSquareQuote, Search } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { StageName } from "@/components/pipeline/stage-settings";
import {
  clearDiscoveryAnswerAction,
  getDealDiscoveryAction,
  saveDiscoveryAnswerAction,
  searchObjectionsAction,
} from "@/modules/playbook/actions";
import type { DealDiscovery, DiscoveryItem, ObjectionView } from "@/modules/playbook/types";

type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

/**
 * Discovery (E15-08), in the deal drawer: the questions to ask for the deal's products at its
 * stage. Ticking one off saves what the buyer said on the deal and notes it on the timeline.
 */
export function DiscoveryPanel({ dealId }: { dealId: string }) {
  const router = useRouter();
  const [state, setState] = useState<Load<DealDiscovery>>({ status: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getDealDiscoveryAction(dealId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [dealId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  const done = state.status === "ready" ? state.data.items.filter((i) => i.answered).length : 0;
  const total = state.status === "ready" ? state.data.items.length : 0;

  return (
    <section aria-labelledby="discovery-h" className="flex flex-col gap-2" data-discovery>
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="discovery-h" className="text-[15px] font-semibold">
          Discovery
        </h3>
        {total > 0 && (
          <span className="text-mute text-xs" data-discovery-progress>
            {done} of {total} asked
          </span>
        )}
      </div>
      {state.status === "loading" && <GhostRows count={2} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Discovery didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {state.status === "ready" &&
        (state.data.items.length === 0 ? (
          <p className="text-mute text-sm" data-discovery-empty>
            {state.data.closed ? (
              "The deal is closed, so there is nothing left to ask."
            ) : !state.data.hasProducts ? (
              "Add the deal's products to see the questions to ask."
            ) : (
              <>
                No discovery guide for these products at <StageName stage={state.data.stage} />{" "}
                yet.{" "}
              </>
            )}
            {state.data.noGuide && (
              <Link href="/playbook" className="underline">
                Playbook
              </Link>
            )}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {state.data.items.map((item) => (
              <Question
                key={item.question}
                dealId={dealId}
                item={item}
                canEdit={state.data.canEdit}
                onSaved={() => {
                  void load();
                  router.refresh();
                }}
              />
            ))}
          </ul>
        ))}
    </section>
  );
}

function Question({
  dealId,
  item,
  canEdit,
  onSaved,
}: {
  dealId: string;
  item: DiscoveryItem;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState(item.answer);
  const [busy, start] = useTransition();

  function save() {
    start(async () => {
      const res = await saveDiscoveryAnswerAction(dealId, {
        question: item.question,
        answer,
        guideId: item.guideId,
      });
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Answer saved");
      setOpen(false);
      onSaved();
    });
  }

  function clear() {
    start(async () => {
      const res = await clearDiscoveryAnswerAction(dealId, item.question);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Question unticked");
      setAnswer("");
      setOpen(false);
      onSaved();
    });
  }

  return (
    <li className="bg-soft rounded-2xl px-3 py-2.5" data-question={item.question}>
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className={cn(
            "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]",
            item.answered ? "bg-ink border-ink text-shell" : "border-mute",
          )}
        >
          {item.answered && <Check className="size-3" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {item.question}
            <span className="sr-only">{item.answered ? " (asked)" : " (not asked yet)"}</span>
          </p>
          {item.answered && !open && (
            <>
              {item.answer ? (
                <p className="text-sm whitespace-pre-line" data-answer>
                  {item.answer}
                </p>
              ) : (
                <p className="text-mute text-sm italic">Asked, no answer noted.</p>
              )}
              <p className="text-mute text-xs">
                {item.answeredBy}
                {item.answeredAt ? `, ${fmt.date(item.answeredAt)}` : ""}
              </p>
            </>
          )}
          {open && (
            <form
              className="flex flex-col gap-2 pt-2"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <label className="sr-only" htmlFor={`ans-${item.question}`}>
                What the buyer said
              </label>
              <textarea
                id={`ans-${item.question}`}
                rows={3}
                maxLength={2000}
                value={answer}
                autoFocus
                placeholder="What the buyer said"
                onChange={(e) => setAnswer(e.target.value)}
                className="bg-card border-line focus:ring-ink/20 w-full resize-y rounded-2xl border px-3 py-2 text-sm outline-none focus:ring-2"
              />
              <div className="flex flex-wrap justify-end gap-2">
                {item.answered && (
                  <AppButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={clear}
                    disabled={busy}
                  >
                    Untick
                  </AppButton>
                )}
                <AppButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setAnswer(item.answer);
                    setOpen(false);
                  }}
                  disabled={busy}
                >
                  Cancel
                </AppButton>
                <AppButton type="submit" size="sm" loading={busy}>
                  Save answer
                </AppButton>
              </div>
            </form>
          )}
        </div>
        {canEdit && !open && (
          <AppButton
            size="sm"
            variant="tertiary"
            onClick={() => setOpen(true)}
            aria-label={`${item.answered ? "Edit the answer to" : "Tick off"}: ${item.question}`}
          >
            {item.answered ? "Edit" : "Tick off"}
          </AppButton>
        )}
      </div>
    </li>
  );
}

/** Searches objections; with a deal, only those that fit its products and sector. */
function useObjectionSearch(dealId: string | null, enabled: boolean) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<Load<ObjectionView[]>>({ status: "loading" });
  const latest = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const turn = ++latest.current;
    const t = setTimeout(
      () => {
        void searchObjectionsAction(query, dealId)
          .catch(() => null)
          .then((res) => {
            if (turn !== latest.current) return;
            setState(res?.ok ? { status: "ready", data: res.data } : { status: "error" });
          });
      },
      query ? 200 : 0,
    );
    return () => clearTimeout(t);
  }, [query, dealId, enabled]);

  return { query, setQuery, state };
}

function SearchBox({
  id,
  value,
  onChange,
  autoFocus,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className="bg-soft focus-within:border-ink flex h-[34px] items-center gap-2 rounded-full border-[1.5px] border-transparent px-3">
      <Search className="text-mute size-3.5" aria-hidden />
      <label htmlFor={id} className="sr-only">
        Search objections
      </label>
      <input
        id={id}
        type="search"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search objections, e.g. price"
        className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
      />
    </div>
  );
}

/** Objections (E15-08), in the deal drawer: the answers that fit this deal, searchable. */
export function ObjectionsPanel({ dealId }: { dealId: string }) {
  const { query, setQuery, state } = useObjectionSearch(dealId, true);
  return (
    <section aria-labelledby="objections-h" className="flex flex-col gap-2" data-objections-panel>
      <h3 id="objections-h" className="text-[15px] font-semibold">
        Objections
      </h3>
      <SearchBox id={`obj-${dealId}`} value={query} onChange={setQuery} />
      {state.status === "loading" && <GhostRows count={1} />}
      {state.status === "error" && (
        <p className="text-danger text-sm" role="alert">
          Objections didn&apos;t load. Try the search again.
        </p>
      )}
      {state.status === "ready" &&
        (state.data.length === 0 ? (
          <p className="text-mute text-sm">
            {query.trim()
              ? "No answer for that yet. A manager can add one on the Playbook page."
              : "No objections for this deal's products and sector yet."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {state.data.map((o) => (
              <li key={o.id}>
                <details className="bg-soft rounded-2xl px-3 py-2" data-objection-hit={o.text}>
                  <summary className="cursor-pointer text-sm font-medium">{o.text}</summary>
                  <p className="pt-1.5 text-sm whitespace-pre-line">{o.answer}</p>
                  <div className="flex justify-end pt-1">
                    <AppButton
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(o.answer)
                          .then(() => notify.success("Answer copied"))
                          .catch(() => notify.error("Couldn't copy. Select the text instead."))
                      }
                    >
                      Copy answer
                    </AppButton>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

/**
 * Insert an objection's answer (E15-08): the composer's picker, beside Insert template. With a
 * deal, only answers that fit it are offered. The rep can still edit the text after.
 */
export function ObjectionPicker({
  dealId = null,
  onInsert,
}: {
  dealId?: string | null;
  onInsert: (answer: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { query, setQuery, state } = useObjectionSearch(dealId, open);
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div>
        <AppButton
          type="button"
          size="sm"
          variant="ghost"
          icon={MessageSquareQuote}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          Insert objection answer
        </AppButton>
      </div>
      {open && (
        <div className="bg-soft/60 flex flex-col gap-1.5 rounded-2xl p-2" data-objection-picker>
          <SearchBox id={id} value={query} onChange={setQuery} autoFocus />
          {state.status === "loading" && <GhostRows count={1} />}
          {state.status === "error" && (
            <p className="text-danger text-xs" role="alert">
              Objections didn&apos;t load.
            </p>
          )}
          {state.status === "ready" &&
            (state.data.length === 0 ? (
              <p className="text-mute px-2 text-xs">No objection matches.</p>
            ) : (
              <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                {state.data.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onInsert(o.answer);
                        setOpen(false);
                      }}
                      className="hover:bg-card w-full rounded-xl px-2 py-1.5 text-left"
                    >
                      <span className="block text-[13px] font-medium">{o.text}</span>
                      <span className="text-mute line-clamp-1 block text-xs">{o.answer}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      )}
    </div>
  );
}
