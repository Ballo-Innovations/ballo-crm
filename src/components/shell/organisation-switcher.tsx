"use client";

import { useTransition } from "react";
import { Building2, Check, ChevronsUpDown } from "lucide-react";

import type { ShellOrganisation } from "@/components/shell/app-shell";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { notify } from "@/components/feedback/notify";
import { cn } from "@/lib/utils";
import { switchOrganisationAction } from "@/modules/organisations/actions";

/**
 * Which organisation the session is in (ADR-005), in the sidebar above the user. For someone in
 * one organisation it is a label; for someone in several it opens the list to switch. A trial
 * shows its days left underneath.
 */
export function OrganisationSwitcher({
  organisation,
  collapsed,
}: {
  organisation: ShellOrganisation;
  collapsed: boolean;
}) {
  const [pending, start] = useTransition();
  const trial =
    organisation.readOnly?.reason === "PAYMENT_OVERDUE"
      ? "Payment overdue"
      : organisation.trialDaysLeft === null
        ? null
        : organisation.trialDaysLeft === 0
          ? "Trial ended"
          : `Trial: ${organisation.trialDaysLeft} ${organisation.trialDaysLeft === 1 ? "day" : "days"} left`;

  const label = (
    <>
      <span aria-hidden className="bg-soft grid size-9 shrink-0 place-items-center rounded-full">
        <Building2 className="size-4" />
      </span>
      <span className={cn("min-w-0 flex-1 text-left leading-tight", collapsed && "md:hidden")}>
        <span className="block truncate text-sm font-semibold">{organisation.name}</span>
        {trial && <span className="text-mute block truncate text-xs">{trial}</span>}
      </span>
    </>
  );
  const row = cn(
    "mt-auto flex w-full items-center gap-3 rounded-full px-1.5 py-1.5",
    collapsed && "md:justify-center",
  );

  if (!organisation.others.length) {
    return (
      <div className={row} title={organisation.name} data-testid="organisation">
        {label}
      </div>
    );
  }

  const switchTo = (id: string) =>
    start(async () => {
      try {
        await switchOrganisationAction(id);
      } catch {
        notify.error("Could not switch organisation. Try again.");
      }
    });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Organisation: ${organisation.name}. Switch organisation`}
        title={organisation.name}
        disabled={pending}
        data-testid="organisation"
        className={cn(row, "hover:bg-soft transition-colors disabled:opacity-60")}
      >
        {label}
        <ChevronsUpDown
          aria-hidden
          className={cn("text-mute mr-1.5 size-4 shrink-0", collapsed && "md:hidden")}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="bg-card text-ink w-64 rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
      >
        <DropdownMenuItem
          disabled
          className="rounded-2xl px-3 py-2.5 text-sm font-semibold opacity-100"
        >
          <span className="min-w-0 flex-1 truncate">{organisation.name}</span>
          <Check aria-hidden className="size-4" />
        </DropdownMenuItem>
        {organisation.others.map((other) => (
          <DropdownMenuItem
            key={other.id}
            onSelect={() => switchTo(other.id)}
            className="focus:bg-soft rounded-2xl px-3 py-2.5 text-sm font-medium"
          >
            <span className="min-w-0 flex-1 truncate">{other.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
