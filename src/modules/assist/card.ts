// assist module - a business card photo on the new-lead form (design system, "AI input modes on
// forms"). Brutus reads the card (contact-extract with an image); the values fill the lead form
// for the person to check. Nothing is saved, and the photo is not stored.

import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors";
import { readBusinessCard } from "@/lib/llm";
import { assertCan, type RbacUser } from "@/lib/rbac";

import type { FillResult } from "./types";

/** About 4 MB of photo once encoded; the browser shrinks larger photos before sending. */
export const MAX_CARD_CHARS = 6_000_000;

const cardSchema = z
  .string()
  .max(MAX_CARD_CHARS, "That photo is too large. Try a smaller one.")
  .regex(/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=]+$/i, "Use a JPG, PNG or WebP photo.");

export async function readCard(user: RbacUser, raw: unknown): Promise<FillResult> {
  assertCan(user, "records.edit");
  const image = cardSchema.parse(raw);
  const card = await readBusinessCard(user.organisationId, image);
  if (!card) {
    throw new AppError(
      "VALIDATION",
      "Brutus could not read a name, phone or email on that photo. Try a sharper photo, or paste the details.",
    );
  }
  const values: Record<string, string> = {};
  const name = [card.firstName, card.lastName].filter(Boolean).join(" ");
  if (name) values.contactName = name;
  if (card.company) values.company = card.company;
  if (card.email) values.email = card.email;
  if (card.phone) values.phone = card.phone;
  values.source = "Business card";
  if (card.jobTitle) values.notes = card.jobTitle;
  return { values, source: "brutus" };
}
