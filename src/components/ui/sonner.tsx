"use client";

import { useSyncExternalStore } from "react";
import { Toaster as Sonner } from "sonner";

const PHONE = "(max-width: 767px)";
const subscribe = (cb: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

/**
 * Toast region per docs/03-design/01-design-system.md "Toasts": bottom centre, 22px up
 * (top centre on phones, where the bottom holds drawer actions such as Save and Convert),
 * newest at the bottom, up to 3 with 8px gaps. Toasts themselves are drawn by
 * `notify` (src/components/feedback/notify.tsx); don't call sonner's `toast()` directly.
 */
export function Toaster() {
  const phone = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
  return (
    <Sonner
      position={phone ? "top-center" : "bottom-center"}
      offset={22}
      mobileOffset={14}
      gap={8}
      visibleToasts={3}
      expand
      containerAriaLabel="Notifications"
      toastOptions={{
        unstyled: true,
        classNames: { toast: "flex w-full justify-center pointer-events-none" },
      }}
    />
  );
}
