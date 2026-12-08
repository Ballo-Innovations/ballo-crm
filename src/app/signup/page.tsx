import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { NebulaBackdrop } from "@/components/marketing/nebula-backdrop";
import { CompassMark } from "@/components/shared/compass-mark";
import { LineShadowText } from "@/components/ui/line-shadow-text";
import { getSessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { PLANS, planFromParam, TRIAL_DAYS } from "@/lib/plans";
import { siteConfig } from "@/lib/site";

import { PromoProvider, SignupHeading, SignupLede } from "./promo-context";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = {
  title: "Start your free trial",
  description: `Set up ${siteConfig.name} for your team. ${TRIAL_DAYS} days free, no card needed.`,
};

/** The same dark island as the login page (docs/03-design/01-design-system.md "Login page"). */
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
 * Sign-up (ADR-005): creates the person and their workspace as a new organisation, on a trial
 * or, with a promo code, with full access, and sends them to onboarding. `?plan=` comes from
 * the pricing page.
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  if (await getSessionUser()) redirect(HOME_PATH);
  const plan = planFromParam((await searchParams).plan);

  return (
    <PromoProvider initial={null}>
      <main className="bg-shell text-ink relative isolate grid min-h-dvh overflow-hidden lg:grid-cols-[1.15fr_1fr]">
        {/* One backdrop behind the whole page, as on sign-in: the island sits on top of it. */}
        <NebulaBackdrop fade={false} seed={5} intensity={0.4} />
        <section className="relative flex min-w-0 flex-col justify-between gap-8 px-5 pt-6 pb-2 lg:py-8 lg:pr-6 lg:pl-10">
          <Link
            href="/"
            data-logo-hover=""
            className="flex items-center gap-2.5 self-start text-2xl font-bold"
          >
            <CompassMark label={siteConfig.name} motion="settle" />
            <span aria-hidden>{siteConfig.name}</span>
          </Link>
          <div>
            <p className="text-[46px] leading-[0.92] font-bold tracking-[-0.045em] lg:text-[clamp(56px,6.4vw,104px)]">
              <span className="block">Your pipeline,</span>
              <span className="text-mute/60 block">
                in <LineShadowText>one place.</LineShadowText>
              </span>
            </p>
            <p className="text-mute mt-3 max-w-[440px] text-[15px] leading-normal lg:mt-6 lg:text-lg">
              <SignupLede trialDays={TRIAL_DAYS} planName={PLANS[plan].name} />
            </p>
          </div>
          <p className="text-mute hidden text-sm lg:block">
            © {new Date().getFullYear()} {siteConfig.name}
          </p>
        </section>

        <section
          style={ISLAND_TOKENS}
          className="text-ink lg:rounded-card relative m-2.5 flex flex-col justify-center gap-8 overflow-hidden rounded-3xl bg-[#0d0d0d] px-[22px] py-8 lg:m-3.5 lg:justify-between lg:px-7 dark:bg-[#050505] dark:ring-1 dark:ring-[#2a2a2a]"
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(520px_360px_at_90%_0%,rgb(255_255_255/0.08),transparent_60%),radial-gradient(420px_320px_at_0%_100%,rgb(255_255_255/0.05),transparent_60%)]"
          />
          <div className="hidden lg:block" />
          <div className="relative mx-auto w-full max-w-[540px]">
            <h1 className="mb-7 text-[15px] font-extrabold tracking-[0.1em] uppercase">
              <SignupHeading />
            </h1>
            <SignupForm plan={plan} />
          </div>
          <p className="text-mute relative flex items-center justify-center gap-2 text-[13px]">
            <ShieldCheck className="size-4" aria-hidden />
            <span>
              Already have an account?{" "}
              <Link href="/login" className="text-ink font-semibold underline underline-offset-4">
                Sign in
              </Link>
            </span>
          </p>
        </section>
      </main>
    </PromoProvider>
  );
}
