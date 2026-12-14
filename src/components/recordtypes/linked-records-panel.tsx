"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { formatValue } from "@/modules/customfields/service";
import { listLinkedRecordsAction } from "@/modules/recordtypes/actions";
import { listColumns } from "@/modules/recordtypes/service";
import type { LinkKey, LinkedGroup, LinkedView, RecordRow } from "@/modules/recordtypes/types";

import { RecordForm } from "./record-form";
import { RecordPanel } from "./record-panel";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; data: LinkedView };

/**
 * The organisation's own records linked to an account, a person or a deal, on that record's
 * page (E22-04): one section per record type that can be linked there, each record opening in
 * place, and "Add" to make one already linked. It loads by itself, so a drawer only has to
 * place it, and shows nothing at all for an organisation with no such record types.
 */
export function LinkedRecordsPanel({ link, id }: { link: LinkKey; id: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await listLinkedRecordsAction(link, id).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [link, id]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  // Most organisations have no record types of their own: no placeholder flashes for them.
  if (state.status === "loading") return null;
  if (state.status === "error") {
    return (
      <section className="flex items-center justify-between gap-2" data-linked-records="error">
        <p className="text-mute text-sm">The linked records didn&apos;t load.</p>
        <AppButton size="sm" variant="tertiary" onClick={() => void load()}>
          Try again
        </AppButton>
      </section>
    );
  }
  return (
    <>
      {state.data.groups.map((g) => (
        <Group key={g.type.key} group={g} canAdd={state.data.canAdd} onChanged={load} />
      ))}
    </>
  );
}

function Group({
  group,
  canAdd,
  onChanged,
}: {
  group: LinkedGroup;
  canAdd: boolean;
  onChanged: () => Promise<void>;
}) {
  const { type, records } = group;
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const headingId = `linked-${type.key}-h`;
  const one = type.nameOne.toLowerCase();

  async function changed() {
    setReloading(true);
    await onChanged();
    setReloading(false);
  }

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2"
      data-linked-records={type.key}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-[15px] font-semibold">
          {type.nameMany}
          {records.length > 0 && (
            <span className="text-mute ml-1.5 font-normal tabular-nums">{records.length}</span>
          )}
        </h3>
        {canAdd && !adding && (
          <AppButton size="sm" variant="tertiary" icon={Plus} onClick={() => setAdding(true)}>
            {`Add ${one}`}
          </AppButton>
        )}
      </div>

      {adding && (
        <div className="bg-soft/60 rounded-2xl p-3">
          <RecordForm
            type={type}
            preset={group.addAs ?? undefined}
            pinned={false}
            onCancel={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              void changed();
            }}
          />
        </div>
      )}

      {reloading && records.length === 0 ? (
        <GhostRows count={1} />
      ) : records.length === 0 && !adding ? (
        <p className="text-mute text-sm">{`No ${type.nameMany.toLowerCase()} linked here yet.`}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {records.map((r) => (
            <li key={r.id} className="bg-soft rounded-2xl">
              <button
                type="button"
                aria-expanded={openId === r.id}
                onClick={() => setOpenId((cur) => (cur === r.id ? null : r.id))}
                className="hover:bg-line flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-sm transition-colors"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{r.name}</span>
                  <Summary type={type} record={r} />
                </span>
                <ChevronDown
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 transition-transform",
                    openId === r.id && "rotate-180",
                  )}
                />
              </button>
              {openId === r.id && (
                <div className="border-line border-t px-3.5 py-3">
                  <RecordPanel
                    inline
                    type={type}
                    record={r}
                    onChanged={() => void changed()}
                    onDeleted={() => {
                      setOpenId(null);
                      void changed();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The record's first few values on one line, so the list says something before it is opened. */
function Summary({ type, record }: { type: LinkedGroup["type"]; record: RecordRow }) {
  const parts = listColumns(type.fields)
    .map((f) => {
      const text = formatValue(f, record.values[f.key]);
      return text === null ? null : `${f.label}: ${text}`;
    })
    .filter((p): p is string => p !== null);
  if (!parts.length) return null;
  return <span className="text-mute block truncate text-xs">{parts.join(" · ")}</span>;
}
