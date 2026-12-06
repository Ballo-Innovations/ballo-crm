"use client";

import Link from "next/link";
import { Building2, CalendarPlus, Handshake, Plus, UserPlus, type LucideIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Role } from "@/lib/auth-session";

import { useVocabulary } from "@/components/industry/industry-provider";

import { createActionsFor, type CreateAction } from "./create-actions";

export const CREATE_ICONS: Record<CreateAction["id"], LucideIcon> = {
  "new-lead": UserPlus,
  "new-account": Building2,
  "new-opportunity": Handshake,
  "log-engagement": CalendarPlus,
};

/**
 * Quick add in the top bar: a short menu of the records this role may create, each opening the
 * real form. Roles that can create nothing (Legal, Read only) don't get the button.
 */
export function QuickAdd({ role }: { role: Role }) {
  const actions = createActionsFor(role, useVocabulary());
  if (!actions.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Quick add"
        title="Quick add"
        className="bg-ink text-card sm:bg-signal sm:text-signal-fg flex size-11 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-transform active:scale-[0.97] sm:w-auto sm:justify-start sm:p-1.5 sm:pr-5"
      >
        <span className="sm:bg-signal-fg sm:text-signal grid size-[34px] place-items-center rounded-full">
          <Plus aria-hidden className="size-[18px] sm:size-4" />
        </span>
        <span className="hidden sm:inline">Quick add</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="bg-card text-ink border-line w-60 rounded-3xl border p-2 shadow-[0_24px_60px_rgb(0_0_0/0.16)]"
      >
        {actions.map((a) => {
          const Icon = CREATE_ICONS[a.id];
          return (
            <DropdownMenuItem
              key={a.id}
              asChild
              className="focus:bg-soft flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium"
            >
              <Link href={a.href}>
                <span className="bg-soft grid size-8 place-items-center rounded-full">
                  <Icon aria-hidden className="size-4" />
                </span>
                {a.title}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
