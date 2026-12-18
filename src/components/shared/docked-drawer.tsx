"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";

import { BrutusRecordButton } from "@/components/brutus/brutus-dock";
import { cn } from "@/lib/utils";

/**
 * The open record lives in the URL (`?open=<id>`) so a drawer can be shared or reloaded.
 * Pages using this need a <Suspense> boundary (useSearchParams).
 */
export function useOpenParam() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const openId = params.get("open");
  const setOpenId = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params);
      if (id) next.set("open", id);
      else next.delete("open");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  return [openId, setOpenId] as const;
}

/** Wraps the list and its detail modal. Kept for the call sites; the modal no longer docks. */
export function DockedSplit({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  // No min-h-0: inside the scrolling <main> (a flex column) it would let the split shrink to the
  // window, and the list's card would end there while its rows ran on below it.
  return <div className={cn("relative flex gap-0", className)}>{children}</div>;
}

/**
 * A form's actions inside a detail modal: pinned to the bottom of the scrolling body so Save is
 * always in reach, Cancel (outline) on the left and the named action (black) on the right, per
 * the design system's drawer footer. Put it last inside the <form> so submit still works.
 */
export function DrawerActions({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-drawer-actions=""
      className="bg-card border-line sticky -bottom-5 z-10 -mx-6 mt-auto -mb-5 flex justify-between gap-2.5 border-t px-6 py-4"
    >
      {children}
    </div>
  );
}

const WIDTH = {
  md: "md:max-w-[720px]",
  lg: "md:max-w-[960px]",
  xl: "md:max-w-[1080px]",
} as const;

/**
 * Detail modal per docs/03-design/01-design-system.md "Detail modal" (it replaced the docked
 * drawer): a centred card over a dimmed, blurred scrim. Esc, the scrim or ✕ closes; focus moves
 * in on open and back to the opener on close. On phones it fills the screen inset by 8px.
 * The name stays `DockedDrawer` so every detail view in the app switches together.
 */
export function DockedDrawer({
  open,
  onClose,
  title,
  subtitle,
  avatar,
  tabs,
  footer,
  record = true,
  size = "md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  avatar?: React.ReactNode;
  tabs?: React.ReactNode;
  footer?: React.ReactNode;
  /** A record's detail (the default) gets "Ask Brutus about this record" on phones; a form does not. */
  record?: boolean;
  /** md 720px (the default); lg 960px and xl 1080px for a preview or an editor beside one. */
  size?: keyof typeof WIDTH;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  // a line under the header once the body scrolls, so cut-off content never runs into the title
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScrolled(false);
    opener.current = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // let an open confirm dialog or menu handle its own Esc first
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !document.querySelector("[data-slot$='-content'][data-state='open']")
      )
        onClose();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The floating Brutus button hides while a modal is open, so it never covers the footer.
    document.body.dataset.modal = "open";
    return () => {
      delete document.body.dataset.modal;
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, [open, onClose]);

  return (
    <div
      aria-hidden={!open}
      inert={!open}
      className={cn(
        "ease-ballo fixed inset-0 z-40 grid place-items-center p-2 transition-opacity duration-200 md:p-6",
        // With Brutus docked (AppShell), centre in the space beside it instead of under it.
        "md:group-data-[brutus=open]/shell:pr-[438px]",
        open ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <div
        data-modal-scrim=""
        aria-hidden
        onClick={onClose}
        // The blur only while open: a closed modal stays mounted on every page that has one, and
        // a full-screen backdrop-filter costs a repaint of everything under it.
        className={cn("absolute inset-0 bg-black/30", open && "backdrop-blur-[3px]")}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "bg-card ease-ballo relative flex w-full flex-col overflow-hidden rounded-3xl shadow-[0_24px_80px_rgb(0_0_0/0.25)] transition-transform duration-200 outline-none",
          "h-full max-md:max-h-[calc(100dvh-16px)] md:h-auto md:max-h-[min(86dvh,880px)]",
          WIDTH[size],
          open ? "scale-100" : "scale-[0.97]",
        )}
      >
        <div
          data-drawer-header=""
          className={cn(
            "border-b px-6 pt-6 transition-colors",
            tabs ? "pb-4" : "pb-1",
            scrolled ? "border-line" : "border-transparent",
          )}
        >
          <div className="flex items-start gap-3">
            {avatar}
            <div className="min-w-0 flex-1">
              <h2 className="text-[22px] leading-tight font-semibold">{title}</h2>
              {subtitle && <p className="text-mute text-[13px]">{subtitle}</p>}
            </div>
            {open && record && <BrutusRecordButton />}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
            >
              <X className="size-4" />
            </button>
          </div>
          {tabs && <div className="pt-4">{tabs}</div>}
        </div>
        <div
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5"
        >
          {children}
        </div>
        {footer && (
          <div className="border-line flex justify-between gap-2.5 border-t px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
