import Link from "next/link";
import { ShieldCheck } from "lucide-react";

import { NebulaBackdrop } from "@/components/marketing/nebula-backdrop";
import { CompassMark } from "@/components/shared/compass-mark";
import { LineShadowText } from "@/components/ui/line-shadow-text";
import { siteConfig } from "@/lib/site";

import { greetingFor } from "./greeting";

/**
 * The sign-in island is always dark, in both themes, so it re-points the colour tokens for
 * everything inside it (fields, button, alerts). See docs/03-design/01-design-system.md "Login page".
 */
const ISLAND_TOKENS = {
  "--ink": "#ffffff",
  "--shell": "#0d0d0d",
  "--card": "#1a1a1a",
  "--soft": "#222222",
  "--line": "#5a5a5a",
  "--mute": "#c4c4c4",
  "--danger": "#fca5a5",
} as React.CSSProperties;

/**
 * The login layout (greeting on the nebula, dark island on the right), shared by sign-in,
 * "Forgot password?" and the reset page so all three look the same.
 */
export function AuthScreen({
  heading,
  title,
  children,
  footer,
}: {
  heading: string;
  /** Optional large line under the small uppercase heading, e.g. "To your workspace". */
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const now = new Date();
  return (
    <main className="bg-shell text-ink relative isolate grid min-h-dvh overflow-hidden lg:grid-cols-[1.15fr_1fr]">
      {/* One backdrop behind the whole page: the island sits on top of it, not beside it. */}
      <NebulaBackdrop fade={false} seed={3} intensity={0.4} />
      <section className="relative flex min-w-0 flex-col justify-between gap-8 px-5 pt-6 pb-2 lg:py-8 lg:pr-6 lg:pl-10">
        <Link
          href="/"
          aria-label={`${siteConfig.name} home`}
          data-logo-hover=""
          className="focus-visible:ring-ink flex w-fit items-center gap-2.5 rounded-full text-2xl font-bold outline-none focus-visible:ring-2 focus-visible:ring-offset-4"
        >
          <CompassMark label={siteConfig.name} motion="settle" />
          <span aria-hidden>{siteConfig.name}</span>
        </Link>
        <div>
          <p className="text-[46px] leading-[0.92] font-bold tracking-[-0.045em] lg:text-[clamp(56px,6.4vw,104px)]">
            <span className="block">{greetingFor(now)}.</span>
            <span className="text-mute/60 block">
              Let&apos;s close <LineShadowText>something.</LineShadowText>
            </span>
          </p>
          <p className="text-mute mt-3 max-w-[420px] text-[15px] leading-normal lg:mt-6 lg:text-lg">
            Your pipeline, scores and next best actions are waiting where you left them.
          </p>
        </div>
        <p className="text-mute hidden text-sm lg:block">
          © {now.getFullYear()} {siteConfig.name}
        </p>
      </section>

      <section
        style={ISLAND_TOKENS}
        className="text-ink lg:rounded-card relative m-2.5 flex flex-col justify-center gap-8 overflow-hidden rounded-3xl bg-[#0d0d0d] px-[22px] py-8 lg:m-3.5 lg:justify-between lg:px-10 dark:bg-[#050505] dark:ring-1 dark:ring-[#2a2a2a]"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(520px_360px_at_90%_0%,rgb(255_255_255/0.08),transparent_60%),radial-gradient(420px_320px_at_0%_100%,rgb(255_255_255/0.05),transparent_60%)]"
        />
        <div className="hidden lg:block" />
        <div className="relative mx-auto w-full max-w-[380px]">
          {title ? (
            <div className="mb-7">
              <p className="text-mute text-[13px] font-extrabold tracking-[0.1em] uppercase">
                {heading}
              </p>
              <h1 className="mt-1.5 text-[30px] leading-[1.05] font-bold tracking-[-0.03em] lg:text-[34px]">
                {title}
              </h1>
            </div>
          ) : (
            <h1 className="mb-7 text-[15px] font-extrabold tracking-[0.1em] uppercase">{heading}</h1>
          )}
          {children}
        </div>
        <p className="text-mute relative flex items-center justify-center gap-2 text-[13px]">
          <ShieldCheck className="size-4" aria-hidden />
          {footer ?? (
            <span>
              New to {siteConfig.name}?{" "}
              <Link href="/signup" className="text-ink font-semibold underline underline-offset-4">
                Start a free trial
              </Link>
            </span>
          )}
        </p>
      </section>
    </main>
  );
}
