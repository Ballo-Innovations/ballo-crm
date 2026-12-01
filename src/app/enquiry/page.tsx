import type { Metadata } from "next";

import { EnquiryForm } from "./enquiry-form";

export const metadata: Metadata = {
  title: "Talk to Infratel",
  description: "Tell us what you need and the Infratel team will contact you.",
};

/**
 * Public website form (E9-09): a hosted web-to-lead form a company website links to or embeds.
 * Each submission goes through the lead intake and appears on /leads as "Website form".
 */
export default function EnquiryPage() {
  return (
    <main className="bg-shell text-ink flex min-h-dvh items-start justify-center px-4 py-10 md:items-center">
      <div className="bg-card rounded-card w-full max-w-[560px] p-6 md:p-10">
        <p className="text-mute text-xs font-semibold tracking-wide uppercase">Infratel</p>
        <h1 className="mt-2 text-[28px] leading-tight font-semibold">Talk to our team</h1>
        <p className="text-mute mt-2 text-[15px]">
          Connectivity, data centre or cloud for your business. Tell us what you need and we will
          contact you within one working day.
        </p>
        <EnquiryForm />
      </div>
    </main>
  );
}
