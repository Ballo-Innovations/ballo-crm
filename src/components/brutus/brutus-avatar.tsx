"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";

/** Brutus's face states, in the order a reply moves through them. */
export type BrutusState = "idle" | "thinking" | "searching" | "typing" | "happy";

type Handle = { update: (o: Record<string, unknown>) => void; destroy?: () => void };

/** Light mode: a lime shell with a black headset and face. */
const LIME = {
  name: "brutus-lime",
  color: "#c6f25a",
  trimColor: "#0d0d0d",
  headsetColor: "#0d0d0d",
  screenColor: "#0d0d0d",
};
/** Dark mode: a black shell with lime face lights. */
const INK = {
  name: "brutus-ink",
  color: "#1c1c1a",
  trimColor: "#3a3a36",
  headsetColor: "#0d0d0d",
  screenColor: "#c6f25a",
};

/**
 * The animated Brutus avatar (MIT @chatwoot/captain-avatar, the same one the Ballo helpdesk
 * copilot uses). WebGL2; the package is loaded lazily so it stays out of the main bundle.
 * Where WebGL2 is missing the package draws nothing and the box stays empty.
 */
export function BrutusAvatar({
  size,
  state = "idle",
  shadow = false,
}: {
  size: number;
  state?: BrutusState;
  shadow?: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const handle = useRef<Handle | null>(null);
  const [ready, setReady] = useState(false);
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === "dark" ? INK : LIME;

  useEffect(() => {
    let cancelled = false;
    const host = box.current;
    if (!host) return;
    const el = document.createElement("span");
    host.replaceChildren(el);
    void import("@chatwoot/captain-avatar").then((m) => {
      if (cancelled) return;
      handle.current = m.createCaptainAvatar(el, {
        states: [m.thinking, m.searching, m.typing, m.happy],
        state,
        size,
        theme,
        floorShadow: shadow,
        label: "Brutus",
      }) as Handle;
      setReady(true);
    });
    return () => {
      cancelled = true;
      handle.current?.destroy?.();
      handle.current = null;
      host.replaceChildren();
      setReady(false);
    };
    // The state changes through update() below; a new theme or size rebuilds the avatar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme.name, size, shadow]);

  useEffect(() => {
    handle.current?.update({ state });
  }, [state]);

  // Until the WebGL avatar has loaded, a flat face in the same colours holds its place, so the
  // button never shows as an empty circle.
  return (
    <span
      aria-hidden
      className="relative inline-grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
    >
      {!ready && (
        <span
          className="grid place-items-center rounded-full"
          style={{ width: size * 0.82, height: size * 0.82, background: theme.color }}
        >
          <span
            className="flex items-center justify-center gap-[18%] rounded-[30%]"
            style={{ width: size * 0.5, height: size * 0.34, background: theme.screenColor }}
          >
            <span className="h-[40%] w-[12%] rounded-full" style={{ background: theme.color }} />
            <span className="h-[40%] w-[12%] rounded-full" style={{ background: theme.color }} />
          </span>
        </span>
      )}
      <span ref={box} className="absolute inset-0 grid place-items-center" />
    </span>
  );
}
