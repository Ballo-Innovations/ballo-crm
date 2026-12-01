"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";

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
  return <div className={cn("relative flex min-h-0 gap-0", className)}>{children}</div>;
}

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
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  avatar?: React.ReactNode;
  tabs?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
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
    return () => {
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
        open ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <div
        data-modal-scrim=""
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 bg-black/30 backdrop-blur-[3px]"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "bg-card ease-ballo relative flex w-full flex-col overflow-hidden rounded-3xl shadow-[0_24px_80px_rgb(0_0_0/0.25)] transition-transform duration-200 outline-none",
          "h-full max-md:max-h-[calc(100dvh-16px)] md:h-auto md:max-h-[min(86dvh,880px)] md:max-w-[720px]",
          open ? "scale-100" : "scale-[0.97]",
        )}
      >
        <div className="flex items-start gap-3 px-6 pt-6">
          {avatar}
          <div className="min-w-0 flex-1">
            <h2 className="text-[22px] leading-tight font-semibold">{title}</h2>
            {subtitle && <p className="text-mute text-[13px]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>
        {tabs && <div className="px-6 pt-4">{tabs}</div>}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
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
