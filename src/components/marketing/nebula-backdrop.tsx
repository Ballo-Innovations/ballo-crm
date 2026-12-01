import NebulaSpaceBackground from "@/components/ui/nebula-space-background";
import { cn } from "@/lib/utils";

/**
 * The nebula behind the landing hero and the login greeting, in the monochrome brand
 * (design system, "Nebula backdrop"). Colours come from the theme tokens, so it is soft grey
 * pigment on white in light mode and glowing white cloud on near-black in dark mode. It drifts
 * for a few seconds and then rests, and only a few faint stars twinkle after that.
 * Decorative only. The parent needs `relative isolate overflow-hidden`.
 */
export function NebulaBackdrop({
  fade = true,
  seed = 0,
  intensity = 0.55,
  className,
}: {
  /** Fade out towards the bottom, so whatever follows sits on plain background. */
  fade?: boolean;
  seed?: number;
  /** Cloud strength, 0-1. Lower it where muted text sits on the clouds. */
  intensity?: number;
  className?: string;
}) {
  return (
    <div
      data-nebula
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10",
        fade && "[mask-image:linear-gradient(to_bottom,#000_60%,transparent_100%)]",
        className,
      )}
    >
      <NebulaSpaceBackground
        baseTint="var(--shell)"
        cloudTint="var(--ink)"
        wispTint="var(--signal)"
        glowColor="var(--mute)"
        starColor="var(--ink)"
        intensity={intensity}
        scale={1.5}
        settleSeconds={10}
        cloudSpeed={0.18}
        starDensity={0.1}
        twinkleStrength={0.5}
        twinklePercent={30}
        grain={0.02}
        vignette={0.35}
        seed={seed}
        hoverGlow={false}
      />
    </div>
  );
}
