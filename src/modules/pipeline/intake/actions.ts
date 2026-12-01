"use server";

// pipeline module - lead intake (E9-09). The public website form's server action. No sign-in by
// design: submitWebsiteEnquiry rate-limits per caller and checks a honeypot instead of a role.

import { headers } from "next/headers";

import { clientKey } from "@/modules/integrations/email-inbound/service";

import { submitWebsiteEnquiry } from "./handler";
import type { EnquiryResult } from "./types";

export async function submitEnquiryAction(input: Record<string, string>): Promise<EnquiryResult> {
  try {
    return await submitWebsiteEnquiry(input, { clientKey: clientKey(await headers()) });
  } catch {
    // Never show a database or config error to the public.
    return { ok: false, code: "INTERNAL", message: "That didn't go through. Try again shortly." };
  }
}
