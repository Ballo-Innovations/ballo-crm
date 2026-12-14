"use client";

import { useTransition } from "react";
import { ChevronDown, Download, X } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { notify } from "@/components/feedback/notify";
import { useFormat } from "@/components/shared/organisation-locale";
import { reassignAccountsAction } from "@/modules/accounts/actions";

/**
 * The dark bar that appears when accounts are ticked (R5 design): how many, their ARR, and
 * what can be done to all of them at once. Export downloads only the ticked accounts.
 */
export function BulkBar({
  ids,
  arr,
  owners,
  canAssign,
  onClear,
  onDone,
}: {
  ids: string[];
  /** Total ARR of the ticked accounts, in ngwee. */
  arr: number;
  owners: { id: string; name: string }[];
  canAssign: boolean;
  onClear: () => void;
  onDone: () => void;
}) {
  const fmt = useFormat();
  const [pending, start] = useTransition();
  const n = ids.length;
  const word = n === 1 ? "account" : "accounts";

  function reassign(owner: { id: string; name: string }) {
    start(async () => {
      const res = await reassignAccountsAction({ accountIds: ids, ownerId: owner.id });
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(`${n} ${word} now owned by ${owner.name}`);
      onDone();
    });
  }

  return (
    <div
      role="region"
      aria-label="Selected accounts"
      className="bg-ink text-shell flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl py-1.5 pr-1.5 pl-4 text-[13px]"
    >
      <b className="font-semibold" aria-live="polite">
        {n} selected
      </b>
      <span className="opacity-60 tabular-nums">{fmt.moneyCompact(arr)} ARR</span>
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        {canAssign && owners.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={pending}
              className="bg-signal text-signal-fg inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 font-semibold disabled:opacity-50"
            >
              {pending ? "Reassigning…" : "Reassign owner"}
              <ChevronDown aria-hidden className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="bg-card text-ink max-h-72 w-60 overflow-y-auto rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
            >
              {owners.map((o) => (
                <DropdownMenuItem
                  key={o.id}
                  onSelect={() => reassign(o)}
                  className="focus:bg-soft rounded-2xl px-3 py-2.5 text-sm font-medium"
                >
                  {o.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <a
          href={`/api/v1/export/accounts.csv?ids=${encodeURIComponent(ids.join(","))}`}
          download
          className="inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 font-semibold hover:bg-white/10"
        >
          <Download aria-hidden className="size-3.5" />
          Export
        </a>
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear selection"
          className="grid size-[34px] place-items-center rounded-full hover:bg-white/10"
        >
          <X aria-hidden className="size-4" />
        </button>
      </span>
    </div>
  );
}
