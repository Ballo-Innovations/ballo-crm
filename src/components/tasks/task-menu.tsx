"use client";

import { useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import Link from "next/link";
import { Check, type LucideIcon } from "lucide-react";
import { Dialog as SheetPrimitive, DropdownMenu as MenuPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

/** One line of a menu: a heading, a divider, or something to do. */
export type MenuEntry =
  | { kind: "title"; label: string }
  | { kind: "sep" }
  | {
      kind: "item";
      label: string;
      icon?: LucideIcon;
      /** A picture in place of the icon, such as a person's avatar. */
      lead?: ReactNode;
      /** Grey text at the end: "17:00", "3 open". */
      hint?: string;
      danger?: boolean;
      /** One of a set of choices; the chosen one is ticked. */
      checked?: boolean;
      href?: string;
      onSelect?: () => void;
    };

/** True while the window matches the media query; false on the server and the first render. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Phones (design: 720px and below) get menus as a sheet from the bottom of the screen. */
export const PHONE_QUERY = "(max-width: 720px)";

const ITEM =
  "flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left text-sm font-medium whitespace-nowrap outline-none select-none";

function Line({ entry }: { entry: Extract<MenuEntry, { kind: "item" }> }) {
  const Icon = entry.icon;
  return (
    <>
      {entry.lead ?? (Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null)}
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {entry.hint && <small className="text-mute text-xs tabular-nums">{entry.hint}</small>}
      {entry.checked && <Check aria-hidden className="size-4 shrink-0" />}
    </>
  );
}

/**
 * A menu in the kit's style: a card with rounded items, opened from `trigger`. On a phone the
 * same items come up as a sheet from the bottom of the screen, as in the design.
 */
export function TaskMenu({
  label,
  trigger,
  entries,
  align = "end",
  side = "bottom",
}: {
  /** What a screen reader calls the menu: "Move to", "Task actions". */
  label: string;
  /** The button that opens it. */
  trigger: ReactElement;
  entries: readonly MenuEntry[];
  align?: "start" | "end";
  side?: "top" | "bottom";
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // What was picked runs once the menu has closed and given focus back to its button, so a
  // dialog it opens takes the focus (and hands it back to that button when it closes).
  const picked = useRef<(() => void) | null>(null);
  function afterClose(e: Event) {
    const run = picked.current;
    picked.current = null;
    if (!run) return;
    e.preventDefault();
    triggerRef.current?.focus({ preventScroll: true });
    run();
  }

  if (phone) {
    return (
      <SheetPrimitive.Root open={open} onOpenChange={setOpen}>
        <SheetPrimitive.Trigger asChild ref={triggerRef}>
          {trigger}
        </SheetPrimitive.Trigger>
        <SheetPrimitive.Portal>
          <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
          <SheetPrimitive.Content
            data-slot="sheet-content"
            aria-describedby={undefined}
            onCloseAutoFocus={afterClose}
            className="bg-card text-ink fixed inset-x-2 bottom-2 z-50 max-h-[70vh] overflow-y-auto rounded-3xl p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)] outline-none"
          >
            <SheetPrimitive.Title className="sr-only">{label}</SheetPrimitive.Title>
            <div role="menu" aria-label={label} className="flex flex-col">
              {entries.map((entry, i) => {
                if (entry.kind === "title") {
                  return (
                    <p
                      key={i}
                      className="text-mute px-3 pt-2 pb-1 text-[12.5px] font-semibold break-words"
                    >
                      {entry.label}
                    </p>
                  );
                }
                if (entry.kind === "sep") return <hr key={i} className="border-line mx-2 my-1.5" />;
                const cls = cn(
                  ITEM,
                  "hover:bg-soft focus-visible:bg-soft",
                  entry.danger && "text-danger",
                );
                const role = entry.checked === undefined ? "menuitem" : "menuitemradio";
                if (entry.href) {
                  return (
                    <Link
                      key={i}
                      href={entry.href}
                      role={role}
                      className={cls}
                      onClick={() => setOpen(false)}
                    >
                      <Line entry={entry} />
                    </Link>
                  );
                }
                return (
                  <button
                    key={i}
                    type="button"
                    role={role}
                    aria-checked={entry.checked}
                    className={cls}
                    onClick={() => {
                      picked.current = entry.onSelect ?? null;
                      setOpen(false);
                    }}
                  >
                    <Line entry={entry} />
                  </button>
                );
              })}
            </div>
          </SheetPrimitive.Content>
        </SheetPrimitive.Portal>
      </SheetPrimitive.Root>
    );
  }

  return (
    <MenuPrimitive.Root open={open} onOpenChange={setOpen}>
      <MenuPrimitive.Trigger asChild ref={triggerRef}>
        {trigger}
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content
          data-slot="dropdown-menu-content"
          aria-label={label}
          align={align}
          side={side}
          sideOffset={6}
          collisionPadding={8}
          onClick={(e) => e.stopPropagation()}
          onCloseAutoFocus={afterClose}
          className="bg-card text-ink z-50 max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(340px,calc(100vw-16px))] min-w-[240px] overflow-y-auto rounded-3xl p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16),inset_0_0_0_1px_var(--line)] outline-none"
        >
          {entries.map((entry, i) => {
            if (entry.kind === "title") {
              return (
                <MenuPrimitive.Label
                  key={i}
                  className="text-mute px-3 pt-2 pb-1 text-[12.5px] font-semibold break-words whitespace-normal"
                >
                  {entry.label}
                </MenuPrimitive.Label>
              );
            }
            if (entry.kind === "sep") {
              return <MenuPrimitive.Separator key={i} className="bg-line mx-2 my-1.5 h-px" />;
            }
            const cls = cn(
              ITEM,
              "data-[highlighted]:bg-soft cursor-default",
              entry.danger && "text-danger",
            );
            const role = entry.checked === undefined ? undefined : "menuitemradio";
            if (entry.href) {
              return (
                <MenuPrimitive.Item key={i} asChild className={cls}>
                  <Link href={entry.href}>
                    <Line entry={entry} />
                  </Link>
                </MenuPrimitive.Item>
              );
            }
            return (
              <MenuPrimitive.Item
                key={i}
                role={role}
                aria-checked={entry.checked}
                className={cls}
                onSelect={() => {
                  picked.current = entry.onSelect ?? null;
                }}
              >
                <Line entry={entry} />
              </MenuPrimitive.Item>
            );
          })}
        </MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
