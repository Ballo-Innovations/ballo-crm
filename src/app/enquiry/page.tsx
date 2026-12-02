import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { db } from "@/lib/db";

import { EnquiryForm } from "./enquiry-form";

export const metadata: Metadata = {
  title: "Get in touch",
  description: "Tell us what you need and the team will contact you.",
};

/**
 * Public website form (E9-09): a hosted web-to-lead form a company website links to or embeds.
 * `/enquiry?org=<slug>` is that organisation's form: each submission goes through its lead
 * intake and appears on its /leads as "Website form". Without `org` it is BalloCRM's own
 * "talk to sales" form (ADR-005). An unknown or suspended organisation is a 404.
 */
export default async function EnquiryPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string }>;
}) {
  const slug = (await searchParams).org?.trim().toLowerCase() || undefined;
  // A platform lookup: the slug is what names the organisation, so there is no tenant yet.
  const organisation = slug
    ? await db.organisation.findUnique({
        where: { slug },
        select: { name: true, status: true },
      })
    : null;
  if (slug && (!organisation || organisation.status === "SUSPENDED")) notFound();

  return (
    <main className="bg-shell text-ink flex min-h-dvh items-start justify-center px-4 py-10 md:items-center">
      <div className="bg-card rounded-card w-full max-w-[560px] p-6 md:p-10">
        <p className="text-mute text-xs font-semibold tracking-wide uppercase">
          {organisation ? organisation.name : "BalloCRM · Talk to sales"}
        </p>
        <h1 className="mt-2 text-[28px] leading-tight font-semibold">
          {organisation ? "Tell us what you need" : "Talk to our team"}
        </h1>
        <p className="text-mute mt-2 text-[15px]">
          {organisation
            ? `Leave your details and the ${organisation.name} team will contact you within one working day.`
            : "Tell us about your sales team and what you need from a CRM. We will contact you within one working day."}
        </p>
        <EnquiryForm slug={slug} />
      </div>
    </main>
  );
}
