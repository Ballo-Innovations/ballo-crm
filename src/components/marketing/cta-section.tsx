import { HeroLink } from "./hero-link";
import { BrandMark } from "./brand-logo";
import { WaveBackground } from "./wave-background";

/**
 * The closing island: always dark in both themes, like the login page's sign-in panel. It
 * re-points the colour tokens inside it so text, the button and the waves stay readable.
 */
const ISLAND_TOKENS = {
  "--ink": "#ffffff",
  "--shell": "oklch(0.24 0.12 270)",
  "--card": "oklch(0.29 0.11 268)",
  "--soft": "oklch(0.33 0.1 266)",
  "--line": "oklch(0.42 0.08 262)",
  "--mute": "oklch(0.84 0.04 245)",
} as React.CSSProperties;

export function CtaSection() {
  return (
    <section id="sign-in" className="mx-auto w-full max-w-[1180px] scroll-mt-24 px-2 md:px-4">
      <div
        style={ISLAND_TOKENS}
        className="text-ink md:rounded-panel relative isolate overflow-hidden rounded-[28px] bg-[oklch(0.24_0.12_270)] px-6 py-14 text-center md:px-14 md:py-[72px] dark:bg-[oklch(0.19_0.08_270)] dark:ring-1 dark:ring-[oklch(0.3_0.06_262)]"
      >
        <WaveBackground strength={0.8} flip />
        <div className="mx-auto flex max-w-xl flex-col items-center gap-5">
          <BrandMark />
          <h2 className="text-[34px] leading-[1.02] font-bold tracking-[-0.035em] text-balance md:text-[52px]">
            Your pipeline is waiting.
          </h2>
          <p className="text-mute text-[17px] md:text-lg">
            Invite-only workspace. Your admin manages access.
          </p>
          <HeroLink href="/login" className="mt-2 h-[52px] text-[15px]">
            Sign in
          </HeroLink>
        </div>
      </div>
    </section>
  );
}
