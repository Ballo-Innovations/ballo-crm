import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { LineShadowText } from "@/components/ui/line-shadow-text";
import { TRIAL_DAYS } from "@/lib/plans";

import { PlanCards } from "./plan-cards";
import { SectionIntro } from "./section-intro";

/** Pricing on the landing page: the three plans in kwacha, with a link to the full comparison. */
export function PricingSection() {
  return (
    <section
      id="pricing"
      className="mx-auto w-full max-w-[1180px] scroll-mt-24 px-2 pb-16 md:px-4 md:pb-24"
    >
      <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
        <SectionIntro
          eyebrow="Pricing"
          title={
            <>
              Priced in <LineShadowText>kwacha,</LineShadowText>{" "}
              <span className="text-mute block">per user, per month.</span>
            </>
          }
        />
        <p className="text-mute max-w-[460px] text-[17px] text-pretty md:text-lg">
          Every plan starts with a {TRIAL_DAYS}-day free trial. No card needed, and you can change
          plan as your team grows.
        </p>
      </div>
      <PlanCards className="mt-8 md:mt-10" />
      <Link
        href="/pricing"
        className="hover:bg-soft mt-6 inline-flex items-center gap-2 rounded-full py-2 pr-4 pl-1 text-[15px] font-semibold transition-colors"
      >
        Compare every feature
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}
