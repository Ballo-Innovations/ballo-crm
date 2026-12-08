"use client";

import { useState, useTransition } from "react";
import { Building2, Check, ChevronsUpDown, Plus } from "lucide-react";

import type { ShellOrganisation } from "@/components/shell/app-shell";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { notify } from "@/components/feedback/notify";
import { cn } from "@/lib/utils";
import { switchOrganisationAction } from "@/modules/organisations/actions";

import { NewWorkspaceDialog } from "./new-workspace-dialog";

/**
 * Which organisation the session is in (ADR-005), in the sidebar above the user. It opens the
 * list of the person's workspaces, to switch, and "New workspace" to set up another. A trial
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
  const [creating, setCreating] = useState(false);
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

  const switchTo = (id: string) =>
    start(async () => {
      try {
        await switchOrganisationAction(id);
      } catch {
        notify.error("Could not switch organisation. Try again.");
      }
    });

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Workspace: ${organisation.name}. Switch or add a workspace`}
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
        <DropdownMenuLabel className="text-mute px-3 pt-2 pb-1 text-xs font-medium">
          Workspaces
        </DropdownMenuLabel>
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
        <DropdownMenuSeparator className="bg-line mx-1 my-1.5" />
        <DropdownMenuItem
          onSelect={() => setCreating(true)}
          className="focus:bg-soft rounded-2xl px-3 py-2.5 text-sm font-medium"
        >
          <span aria-hidden className="bg-soft grid size-6 place-items-center rounded-full">
            <Plus className="size-3.5" />
          </span>
          New workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <NewWorkspaceDialog open={creating} onOpenChange={setCreating} current={organisation.name} />
    </>
  );
}
