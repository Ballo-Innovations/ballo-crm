// industry module - the route guard for switched-off features (E20-06).

import "server-only";

import { notFound } from "next/navigation";

import { getSessionUser } from "@/lib/auth";

import { featureEnabled } from "./queries";
import type { FeatureKey } from "./types";

/**
 * For a feature's layout: its pages answer "not found" for an organisation that switched it
 * off. Signed-out requests fall through to the page's own sign-in check.
 */
export async function requireFeature(feature: FeatureKey): Promise<void> {
  const user = await getSessionUser();
  if (user && !(await featureEnabled(user.organisationId, feature))) notFound();
}
