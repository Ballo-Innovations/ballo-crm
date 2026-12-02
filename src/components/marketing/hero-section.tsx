import Link from "next/link";
import { Sparkles } from "lucide-react";
import { LineShadowText } from "@/components/ui/line-shadow-text";

import { HeroLink } from "./hero-link";
import { ProductShowcase } from "./product-showcase";
import { NebulaBackdrop } from "./nebula-backdrop";

/** Option A "Product stage": centred headline over the nebula backdrop, then the app preview. */
// Sign in lives in the header; the hero's main button starts a trial (ADR-005, SaaS).
export function HeroSection() {
  return (
    <section className="relative isolate overflow-hidden px-2 pt-[120px] md:px-4 md:pt-[152px]">
      <NebulaBackdrop className="max-h-[1000px]" />
      <div className="mx-auto flex max-w-[960px] flex-col items-center gap-5 text-center">
        <span className="bg-soft inline-flex items-center gap-2 rounded-full py-1.5 pr-4 pl-1.5 text-[13px] font-semibold md:text-sm">
          <span className="bg-signal text-signal-fg inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs">
            <Sparkles className="size-3" aria-hidden />
            New
          </span>
          Brutus now explains every grade
        </span>
        <h1 className="text-[44px] leading-[0.96] font-bold tracking-[-0.045em] text-balance md:text-[clamp(56px,6.6vw,88px)]">
          The commercial picture,{" "}
          <span className="text-mute block">
            in one <LineShadowText>place.</LineShadowText>
          </span>
        </h1>
        <p className="text-mute max-w-[560px] text-[17px] text-pretty md:text-lg">
          Accounts, pipeline, contracts and engagement in one CRM, with grades you can explain and a
          forecast you can defend.
        </p>
        <div className="mt-2 flex flex-col items-center gap-3 sm:flex-row">
          <HeroLink href="/signup" className="h-[52px] text-[15px]">
            Start free trial
          </HeroLink>
          <Link
            href="#features"
            className="bg-soft hover:bg-line flex h-[52px] items-center rounded-full px-[26px] text-[15px] font-semibold transition-colors"
          >
            See how it works
          </Link>
        </div>
      </div>

      <div id="product" className="scroll-mt-24">
        <ProductShowcase />
      </div>
    </section>
  );
}
