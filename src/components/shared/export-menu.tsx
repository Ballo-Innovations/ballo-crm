"use client";

import { ChevronDown, Download } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ACCOUNTING_FORMATS, FORMAT_LABEL } from "@/modules/accountingexport/service";

/**
 * Export of a list (E21-21): the spreadsheet CSV, or a file laid out for QuickBooks or Sage.
 * `path` is the list's export route and `params` its current filters; `note` says what the
 * accounting files hold, since they leave out what was never billed or received.
 */
export function ExportMenu({
  path,
  params,
  note,
}: {
  path: string;
  params: Record<string, string>;
  note: string;
}) {
  const href = (format?: string) => {
    const qs = new URLSearchParams({ ...params, ...(format ? { format } : {}) }).toString();
    return qs ? `${path}?${qs}` : path;
  };
  const item =
    "focus:bg-soft flex cursor-pointer flex-col items-start gap-0.5 rounded-2xl px-3 py-2.5 text-sm";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="bg-soft hover:bg-line inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold">
        <Download aria-hidden className="size-4" />
        Export
        <ChevronDown aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="bg-card text-ink border-line w-72 rounded-3xl border p-2 shadow-[0_24px_60px_rgb(0_0_0/0.16)]"
      >
        <DropdownMenuItem asChild className={item}>
          <a href={href()} download>
            <span className="font-semibold">Spreadsheet (CSV)</span>
            <span className="text-mute text-xs">Everything the list shows</span>
          </a>
        </DropdownMenuItem>
        {ACCOUNTING_FORMATS.map((f) => (
          <DropdownMenuItem key={f} asChild className={item}>
            <a href={href(f)} download>
              <span className="font-semibold">For {FORMAT_LABEL[f]}</span>
              <span className="text-mute text-xs">{note}</span>
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
