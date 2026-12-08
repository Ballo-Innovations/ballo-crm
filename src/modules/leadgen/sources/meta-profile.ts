// leadgen module - naming a Messenger or Instagram sender from their profile (E13-11). Pure: the
// Graph call comes in through the resolve context, which answers null when the organisation has
// no connected account, in mock mode, or when the person does not share their profile. Each
// sender is looked up once per delivery; an unnamed sender stays unnamed (intake shows Unknown).

import type { ChannelProvider } from "@prisma/client";

import type { IntakeItem } from "@/modules/pipeline/intake/types";

import { asText } from "./meta-payload";
import type { ResolveContext } from "./types";

export type ProfileSpec = {
  provider: Extract<ChannelProvider, "FACEBOOK" | "INSTAGRAM">;
  /** The profile fields asked for. */
  fields: string;
  /** The name a profile gives, or null. */
  name(profile: Record<string, unknown>): string | null;
};

export const MESSENGER_PROFILE: ProfileSpec = {
  provider: "FACEBOOK",
  fields: "first_name,last_name",
  name: (p) => [asText(p.first_name), asText(p.last_name)].filter(Boolean).join(" ").trim() || null,
};

export const INSTAGRAM_PROFILE: ProfileSpec = {
  provider: "INSTAGRAM",
  fields: "name,username",
  name: (p) => asText(p.name) ?? asText(p.username),
};

/** The items with each unnamed sender's profile name filled in where it can be read. */
export async function withProfileNames(
  items: readonly IntakeItem[],
  ctx: ResolveContext,
  spec: ProfileSpec,
): Promise<IntakeItem[]> {
  const names = new Map<string, string | null>();
  const out: IntakeItem[] = [];
  for (const item of items) {
    const sender = item.identities?.[0]?.value;
    if (item.contactName || !sender) {
      out.push(item);
      continue;
    }
    if (!names.has(sender)) {
      let name: string | null = null;
      try {
        const profile = await ctx.graph(spec.provider, `/${encodeURIComponent(sender)}`, {
          fields: spec.fields,
        });
        name = profile ? spec.name(profile) : null;
      } catch {
        name = null;
      }
      names.set(sender, name);
    }
    out.push({ ...item, contactName: names.get(sender) ?? null });
  }
  return out;
}
