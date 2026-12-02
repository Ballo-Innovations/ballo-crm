import type { Metadata } from "next";
import { Check, Minus } from "lucide-react";

import { CtaSection } from "@/components/marketing/cta-section";
import { PlanCards } from "@/components/marketing/plan-cards";
import { SectionIntro } from "@/components/marketing/section-intro";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { LineShadowText } from "@/components/ui/line-shadow-text";
import { PLAN_COMPARISON, PLAN_ORDER, PLANS, planPriceLabel, TRIAL_DAYS } from "@/lib/plans";
import { siteConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: "Pricing",
  description: `${siteConfig.name} plans in Zambian kwacha, per user per month. Every plan starts with a ${TRIAL_DAYS}-day free trial.`,
};

const FAQ: { q: string; a: string }[] = [
  {
    q: "How does the free trial work?",
    a: `Sign up, name your company and you have ${TRIAL_DAYS} days on the plan you picked. We do not ask for a card. When the trial ends, tell us which plan you want to carry on with; your data stays where it is.`,
  },
  {
    q: "Can we switch plans later?",
    a: "Yes. Ask us to move you up when the team grows or you want explanations by Brutus AI or the API, and down if you need less. Your accounts, deals and history are kept either way.",
  },
  {
    q: "How are we billed?",
    a: "In Zambian kwacha, per active user, per month. The prices on this page are the prices on the invoice: there is no dollar conversion. Paying online is on its way; until then we invoice you directly.",
  },
  {
    q: "Is our data separate from other companies?",
    a: "Yes. Every company works in its own organisation, and each record belongs to exactly one. People in another organisation cannot see or search your accounts, deals, contracts or activity.",
  },
  {
    q: "Can one person belong to more than one company?",
    a: "Yes. One email can be a member of several organisations, with a different role in each, and switch between them after signing in.",
  },
];

function Cell({ value }: { value: string | boolean }) {
  if (value === true) {
    return (
      <>
        <Check className="mx-auto size-[18px]" aria-hidden />
        <span className="sr-only">Included</span>
      </>
    );
  }
  if (value === false) {
    return (
      <>
        <Minus className="text-mute mx-auto size-[18px]" aria-hidden />
        <span className="sr-only">Not included</span>
      </>
    );
  }
  return <span className="text-sm font-medium">{value}</span>;
}

/** The full pricing page: plans, the feature comparison and common questions. Public. */
export default function PricingPage() {
  return (
    <div className="bg-shell text-ink flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="flex w-full flex-col">
        <section className="mx-auto w-full max-w-[1180px] px-2 pt-[120px] pb-16 md:px-4 md:pt-[152px] md:pb-24">
          <div className="mx-auto flex max-w-[760px] flex-col items-center gap-5 text-center">
            <span className="bg-soft rounded-full px-3.5 py-1.5 text-[13px] font-semibold md:text-sm">
              {TRIAL_DAYS}-day free trial on every plan
            </span>
            <h1 className="text-[44px] leading-[0.96] font-bold tracking-[-0.045em] text-balance md:text-[clamp(56px,6vw,80px)]">
              Simple pricing,{" "}
              <span className="text-mute block">
                in <LineShadowText>kwacha.</LineShadowText>
              </span>
            </h1>
            <p className="text-mute max-w-[560px] text-[17px] text-pretty md:text-lg">
              Pay per user, per month. Start on the plan that fits your team today and change it
              when you need to.
            </p>
          </div>
          <PlanCards className="mt-10 md:mt-14" />
        </section>

        <section
          id="compare"
          className="mx-auto w-full max-w-[1180px] scroll-mt-24 px-2 pb-16 md:px-4 md:pb-24"
        >
          <SectionIntro eyebrow="Compare plans" title="What each plan includes" />
          <div className="bg-main rounded-card relative mt-8 overflow-x-auto p-2 md:mt-10 md:p-4">
            <table className="w-full min-w-[620px] border-collapse text-left text-[15px]">
              <caption className="sr-only">Features by plan</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-[34%] px-3 py-3">
                    <span className="sr-only">Feature</span>
                  </th>
                  {PLAN_ORDER.map((id) => (
                    <th key={id} scope="col" className="px-3 py-3 text-center align-bottom">
                      <span className="block text-base font-semibold">{PLANS[id].name}</span>
                      <span className="text-mute block text-[13px] font-medium">
                        {planPriceLabel(id)}
                        {PLANS[id].pricePerSeat !== null && " per user"}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              {PLAN_COMPARISON.map(({ group, rows }) => (
                <tbody key={group}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={PLAN_ORDER.length + 1}
                      className="text-mute px-3 pt-6 pb-2 text-xs font-semibold tracking-wide uppercase"
                    >
                      {group}
                    </th>
                  </tr>
                  {rows.map((row) => (
                    <tr key={row.label} className="border-line border-t">
                      <th scope="row" className="px-3 py-3 font-medium">
                        {row.label}
                      </th>
                      {PLAN_ORDER.map((id) => (
                        <td key={id} className="px-3 py-3 text-center">
                          <Cell value={row.values[id]} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </section>

        <section
          id="faq"
          className="mx-auto w-full max-w-[1180px] scroll-mt-24 px-2 pb-16 md:px-4 md:pb-24"
        >
          <SectionIntro eyebrow="Questions" title="Before you start" />
          <div className="mt-8 flex max-w-[820px] flex-col gap-2 md:mt-10">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="border-line rounded-card group border px-5 py-4 md:px-6">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold [&::-webkit-details-marker]:hidden">
                  {q}
                  <span
                    aria-hidden
                    className="bg-soft grid size-8 shrink-0 place-items-center rounded-full text-lg leading-none transition-transform duration-200 group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="text-mute mt-3 max-w-[680px] text-[15px] text-pretty">{a}</p>
              </details>
            ))}
          </div>
        </section>

        <CtaSection />
      </main>
      <SiteFooter />
    </div>
  );
}
