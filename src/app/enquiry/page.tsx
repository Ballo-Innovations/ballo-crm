import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { organisationAccess } from "@/lib/organisation-access";
import { getEnquiryView } from "@/modules/enquiry/queries";
import { enquiryTitle } from "@/modules/enquiry/service";

import { EnquiryForm } from "./enquiry-form";

type Search = Promise<{ org?: string | string[] }>;

/** The slug in `?org=`, or null for BalloCRM's own form. */
async function slugOf(searchParams: Search): Promise<string | null> {
  const raw = (await searchParams).org;
  return (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase() || null;
}

/**
 * The organisation a slug names, on the platform client: the slug is what names it, so there is
 * no tenant yet. Read once per request for the title and the page.
 */
const findOrganisation = cache(async (slug: string) => {
  const org = await db.organisation.findUnique({
    where: { slug },
    select: { id: true, name: true, status: true, plan: true, trialEndsAt: true, paidUntil: true },
  });
  return org ? { id: org.id, name: org.name, access: organisationAccess(org, new Date()) } : null;
});

/** The tab names the organisation (hub bug 17): "Get in touch with Luangwa Networks". */
export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  const slug = await slugOf(searchParams);
  const org = slug ? await findOrganisation(slug) : null;
  if (slug && !org) notFound();
  return {
    title: { absolute: enquiryTitle(org?.name ?? "BalloCRM") },
    description: "Message us on WhatsApp, ask for a call back or send us an email.",
  };
}

/**
 * Public website form (E9-09; page review option C, "WhatsApp or a call back"): the page a
 * company website links to, embeds or prints as a QR code. `/enquiry?org=<slug>` is that
 * organisation's form: WhatsApp first when it has a connected number, then a call back or an
 * email. Each request goes through its lead intake and appears on its /leads as "Website form";
 * a call back is also a CALL task for the lead's owner. Without `org` it is BalloCRM's own
 * "talk to sales" form, which lands in the platform's own organisation (ADR-005). An unknown
 * slug is a 404. A suspended or read-only organisation, or one that switched its form off,
 * shows a closed page instead of the form: nothing could be stored, so nothing is asked for.
 */
export default async function EnquiryPage({ searchParams }: { searchParams: Search }) {
  const slug = await slugOf(searchParams);
  if (slug) {
    const org = await findOrganisation(slug);
    if (!org) notFound();
    return <EnquiryForm view={await getEnquiryView(org, { platform: false })} slug={slug} />;
  }
  const own = await findOrganisation(getEnv().PLATFORM_ORG_SLUG);
  return <EnquiryForm view={await getEnquiryView(own, { platform: true })} />;
}
