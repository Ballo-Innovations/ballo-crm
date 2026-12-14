"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { searchLinkTargetsAction } from "@/modules/recordtypes/actions";
import type { LinkKey, LinkOption, LinkRef } from "@/modules/recordtypes/types";

/**
 * Picks the account, person or deal a record is linked to (E22-03): type a name, choose from
 * what matches. The choice posts as the hidden `name` field; blank removes the link.
 */
export function LinkPicker({
  link,
  name,
  label,
  initial,
  error,
  locked = false,
  required = false,
  noun,
}: {
  link: LinkKey;
  /** The form field: accountId, contactId or opportunityId. */
  name: string;
  /** The organisation's word for what is picked ("Household"). */
  label: string;
  initial: LinkRef | null;
  error?: string;
  /** Set when the form was opened from that record: the link is shown, not changed. */
  locked?: boolean;
  /** The form cannot be saved without it, so the label does not say "(optional)". */
  required?: boolean;
  /** What is searched for, when the label is a question ("Who it is from"): "account". */
  noun?: string;
}) {
  const [picked, setPicked] = useState<LinkRef | null>(initial);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<LinkOption[] | null>(null);
  const [searching, setSearching] = useState(false);
  const latest = useRef(0);
  const id = useId();
  const listId = `${id}-list`;
  // An error from the last save stops showing once something is picked, until the next save.
  const [answered, setAnswered] = useState(false);
  useEffect(() => setAnswered(false), [error]);
  const shownError = answered ? undefined : error;

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setFound(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const turn = ++latest.current;
    const t = setTimeout(async () => {
      const res = await searchLinkTargetsAction(link, term).catch(() => null);
      if (turn !== latest.current) return;
      setFound(res?.ok ? res.data : []);
      setSearching(false);
    }, 250);
    return () => clearTimeout(t);
  }, [q, link]);

  const lower = noun ?? label.toLowerCase();
  return (
    <div className="flex flex-col gap-1.5 pt-3" data-link-picker={link}>
      <label htmlFor={id} className={cn("text-[13px] font-semibold", shownError && "text-danger")}>
        {locked || required ? label : `${label} (optional)`}
      </label>
      <input type="hidden" name={name} value={picked?.id ?? ""} />
      {picked ? (
        <div className="bg-soft flex h-[50px] items-center gap-2 rounded-full pr-2 pl-[18px] text-[15px]">
          <span className="min-w-0 flex-1 truncate font-medium">{picked.name}</span>
          {!locked && (
            <button
              type="button"
              id={id}
              aria-label={`Remove ${picked.name}`}
              onClick={() => {
                setPicked(null);
                setQ("");
              }}
              className="hover:bg-line grid size-9 shrink-0 place-items-center rounded-full"
            >
              <X aria-hidden className="size-4" />
            </button>
          )}
        </div>
      ) : (
        <>
          <div
            className={cn(
              "bg-soft focus-within:border-ink focus-within:bg-card flex h-[50px] items-center gap-2 rounded-full border-[1.5px] border-transparent px-[18px]",
              shownError && "border-danger",
            )}
          >
            <Search aria-hidden className="text-mute size-4 shrink-0" />
            <input
              id={id}
              type="search"
              role="combobox"
              aria-expanded={found !== null}
              aria-controls={listId}
              aria-autocomplete="list"
              autoComplete="off"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Type a name to find the ${lower}`}
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            />
          </div>
          <div id={listId} role="listbox" aria-label={`Matching ${lower}`}>
            {searching && found === null && <p className="text-mute px-2 text-xs">Looking...</p>}
            {found !== null && found.length === 0 && (
              <p className="text-mute px-2 text-xs">
                {`Nothing matches "${q.trim()}". Check the spelling${required ? "" : ", or leave this blank"}.`}
              </p>
            )}
            {found !== null && found.length > 0 && (
              <ul className="bg-soft flex flex-col rounded-2xl p-1">
                {found.map((o) => (
                  <li key={o.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked({ id: o.id, name: o.name });
                        setFound(null);
                        setAnswered(true);
                      }}
                      className="hover:bg-line flex w-full items-baseline gap-2 rounded-xl px-3 py-2 text-left text-sm"
                    >
                      <span className="font-medium">{o.name}</span>
                      {o.hint && <span className="text-mute truncate text-xs">{o.hint}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {shownError && <span className="text-danger pl-1 text-xs">{shownError}</span>}
    </div>
  );
}
