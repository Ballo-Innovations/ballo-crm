"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The kit's menu (design system, "Menus"): a card popover 8px below its trigger, 24px radius,
 * items that turn soft on hover or keyboard focus. On phones it opens as a bottom sheet
 * (`data-sheet-menu`, see globals.css). Radix gives it the keyboard: arrows move, Enter picks,
 * Esc closes and focus goes back to the trigger.
 */
export const KitMenu = DropdownMenu;
export const KitMenuTrigger = DropdownMenuTrigger;

export function KitMenuContent({
  className,
  align = "end",
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      data-sheet-menu=""
      align={align}
      sideOffset={8}
      collisionPadding={8}
      className={cn(
        "bg-card text-ink border-line w-72 max-w-[calc(100vw-16px)] rounded-3xl border p-2 shadow-[0_24px_60px_rgb(0_0_0/0.16)] ring-0",
        className,
      )}
      {...props}
    />
  );
}

const ITEM =
  "focus:bg-soft focus:text-ink flex cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium";

/**
 * One action: an icon, the label, an optional second line in --mute and a count on the right.
 * With `href` it is a link (Radix still gives it the menu's keyboard).
 */
export function KitMenuItem({
  className,
  icon: Icon,
  hint,
  trailing,
  danger,
  href,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuItem> & {
  icon?: LucideIcon;
  hint?: string;
  trailing?: React.ReactNode;
  danger?: boolean;
  href?: string;
}) {
  const body = (
    <>
      {Icon && <Icon aria-hidden className={cn("size-4 shrink-0", hint && "mt-0.5 self-start")} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{children}</span>
        {hint && <span className="text-mute text-[13px] font-normal">{hint}</span>}
      </span>
      {trailing != null && <span className="text-mute shrink-0 text-[13px]">{trailing}</span>}
    </>
  );
  const cls = cn(ITEM, danger && "text-danger focus:text-danger", className);
  if (href) {
    return (
      <DropdownMenuItem asChild className={cls} {...props}>
        <Link href={href}>{body}</Link>
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem className={cls} variant={danger ? "destructive" : "default"} {...props}>
      {body}
    </DropdownMenuItem>
  );
}

/** A heading inside the menu ("Account owner"). */
export function KitMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuLabel>) {
  return (
    <DropdownMenuLabel
      className={cn("text-mute px-3 pt-2 pb-1 text-[13px] font-semibold", className)}
      {...props}
    />
  );
}

export function KitMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuSeparator>) {
  return <DropdownMenuSeparator className={cn("bg-line mx-1 my-1.5 h-px", className)} {...props} />;
}

/** Pick one of several (sort, owner): the chosen item is bold with a ✓ on the right. */
export function KitMenuRadioGroup<T extends string>({
  value,
  onValueChange,
  children,
}: {
  value: T;
  onValueChange: (v: T) => void;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenuRadioGroup value={value} onValueChange={(v) => onValueChange(v as T)}>
      {children}
    </DropdownMenuRadioGroup>
  );
}

export function KitMenuRadioItem({
  className,
  hint,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuRadioItem> & { hint?: string }) {
  return (
    <DropdownMenuRadioItem
      className={cn(ITEM, "pr-9 data-[state=checked]:font-semibold", className)}
      {...props}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2.5">{children}</span>
        {hint && <span className="text-mute text-[13px] font-normal">{hint}</span>}
      </span>
    </DropdownMenuRadioItem>
  );
}
