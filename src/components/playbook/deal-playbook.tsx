"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MessageSquareQuote, Search } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { searchObjectionsAction } from "@/modules/playbook/actions";
import type { ObjectionView } from "@/modules/playbook/types";

// The deal's discovery questions and answers moved to its Sales kit tab (page review, 16 Dec
// 2026: src/components/saleskit/deal-sales-kit.tsx); the composer's picker stays here.

type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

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
