"use server";

// pipeline module - lead intake (E9-09). The public website form's server action. No sign-in by
// design: submitWebsiteEnquiry rate-limits per caller and checks a honeypot instead of a role.

import { headers } from "next/headers";

import { getEnv } from "@/lib/env";

import { clientKey } from "@/modules/integrations/email-inbound/service";

import { submitWebsiteEnquiry } from "./handler";
import type { EnquiryResult } from "./types";

/**
 * `slug` is the organisation whose form this is (`/enquiry?org=<slug>`). Without one it is
 * BalloCRM's own "talk to sales" form, which lands in the platform's own organisation
 * (PLATFORM_ORG_SLUG): we run our sales on the product.
 */
export async function submitEnquiryAction(
  input: Record<string, string>,
  slug?: string,
  visitor?: string,
): Promise<EnquiryResult> {
  try {
    return await submitWebsiteEnquiry(input, {
      clientKey: clientKey(await headers()),
      organisationSlug: slug ?? getEnv().PLATFORM_ORG_SLUG,
      visitor: typeof visitor === "string" ? visitor : undefined,
    });
  } catch {
    // Never show a database or config error to the public.
    return { ok: false, code: "INTERNAL", message: "That didn't go through. Try again shortly." };
  }
}
