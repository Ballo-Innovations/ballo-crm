"use client";

import { useState, useTransition } from "react";
import { Paperclip } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { materialLinkForContactAction, materialOptionsAction } from "@/modules/materials/actions";
import { KIND_LABEL } from "@/modules/materials/service";
import type { MaterialRow } from "@/modules/materials/types";

// Sending material from a deal moved to its Sales kit tab (page review, 16 Dec 2026:
// src/components/saleskit/deal-sales-kit.tsx); the composer's Attach menu stays here.

type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

/**
 * The composer's Attach menu (E15-09): picks an active item and puts a fresh link to it in
 * the message. Each link is counted as a send.
 */
export function MaterialPicker({
  contactId,
  onInsert,
}: {
  contactId: string;
  onInsert: (link: string) => void;
}) {
  const [state, setState] = useState<Load<MaterialRow[]> | null>(null);
  const [busy, start] = useTransition();

  function open() {
    if (state) return setState(null);
    setState({ status: "loading" });
    void materialOptionsAction()
      .catch(() => null)
      .then((res) => setState(res?.ok ? { status: "ready", data: res.data } : { status: "error" }));
  }

  function pick(m: MaterialRow) {
    start(async () => {
      const res = await materialLinkForContactAction(m.id, contactId);
      if (!res.ok) return void notify.error(res.error.message);
      onInsert(res.data.link);
      setState(null);
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div>
        <AppButton
          type="button"
          size="sm"
          variant="ghost"
          icon={Paperclip}
          aria-expanded={!!state}
          onClick={open}
        >
          Attach material
        </AppButton>
      </div>
      {state && (
        <div className="bg-soft/60 rounded-2xl p-2" data-material-picker>
          {state.status === "loading" && <GhostRows count={1} />}
          {state.status === "error" && (
            <p className="text-danger text-xs" role="alert">
              Material didn&apos;t load.
            </p>
          )}
          {state.status === "ready" &&
            (state.data.length === 0 ? (
              <p className="text-mute px-2 text-xs">No proof material yet.</p>
            ) : (
              <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                {state.data.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => pick(m)}
                      className="hover:bg-card w-full rounded-xl px-2 py-1.5 text-left disabled:opacity-50"
                    >
                      <span className="block text-[13px] font-medium">{m.title}</span>
                      <span className="text-mute block text-xs">
                        {KIND_LABEL[m.kind]} · {m.fileType}
                      </span>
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
