"use client";

import { useState } from "react";
import { X } from "lucide-react";

/**
 * A Brutus suggestion box the user can close. Closing remembers what was shown (a cookie, read
 * on the server so the box never flashes); it comes back once the suggestion changes.
 */
export function DismissiblePrompts({
  cookie,
  signature,
  label,
  children,
}: {
  cookie: string;
  signature: string;
  label: string;
  children: React.ReactNode;
}) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <div className="relative">
      {children}
      <button
        type="button"
        aria-label={`Close ${label.toLowerCase()}`}
        title="Close"
        data-testid="dismiss-prompts"
        onClick={() => {
          document.cookie = `${cookie}=${encodeURIComponent(signature)}; path=/; max-age=31536000; samesite=lax`;
          setClosed(true);
        }}
        className="hover:bg-soft text-mute hover:text-ink absolute top-3 right-3 grid size-8 place-items-center rounded-full transition-colors md:top-3.5 md:right-4"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}
