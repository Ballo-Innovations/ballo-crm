// leadgen source `x` (E13-25): the pure side. Pages from the X API v2 (direct messages,
// mentions of the company account, recent posts matching the source's keywords) become intake
// items. Only the public handle and display name of a person are kept (spec section 9): never
// their numeric id, bio, location or followers.

import { z } from "zod";

import type { IntakeItem } from "@/modules/pipeline/intake/types";

/** The three things the source reads, each with its own last seen id. */
export const X_STREAMS = ["dms", "mentions", "search"] as const;
export type XStream = (typeof X_STREAMS)[number];

const cursorSchema = z.object({
  dms: z.string().optional(),
  mentions: z.string().optional(),
  search: z.string().optional(),
});
export type XCursor = z.output<typeof cursorSchema>;

/** The organisation's settings: the keywords to watch, and where the last run stopped. */
export const xConfigSchema = z.looseObject({
  keywords: z
    .array(z.string().trim().min(1).max(100))
    .max(20)
    .default([])
    .describe("Posts matching any of these words or phrases are suggested as leads."),
  /** Written by the source after each run; not a form field. */
  cursor: cursorSchema.default({}),
});
export type XConfig = z.output<typeof xConfigSchema>;

const userSchema = z.looseObject({
  id: z.string(),
  username: z.string(),
  name: z.string().nullish(),
});

const postSchema = z.looseObject({
  id: z.string().regex(/^\d+$/),
  text: z.string().default(""),
  author_id: z.string().nullish(),
  sender_id: z.string().nullish(),
  event_type: z.string().nullish(),
  created_at: z.string().nullish(),
});

/** One page of an X API v2 answer, as the adapter returns it. */
export const xPageSchema = z.looseObject({
  data: z.array(postSchema).default([]),
  includes: z.looseObject({ users: z.array(userSchema).default([]) }).default({ users: [] }),
});
export type XPage = z.output<typeof xPageSchema>;

/** What the adapter answers for one stream: a page, or "slow down". */
export type XFetchResult = { ok: true; page: XPage } | { ok: false; rateLimited: true };

/** The X search query for the keywords: any of them, original posts only, no retweets. */
export function searchQuery(keywords: readonly string[]): string | null {
  const terms = keywords.map((k) => k.trim()).filter(Boolean);
  if (!terms.length) return null;
  const any = terms.map((t) => (/\s/.test(t) ? `"${t.replace(/"/g, "")}"` : t)).join(" OR ");
  return `(${any}) -is:retweet`;
}

/** The larger of two numeric post ids (X ids are 64-bit, so compared as BigInt). */
export function newerId(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return BigInt(a) >= BigInt(b) ? a : b;
}

/** The public link to a post. */
export const postUrl = (handle: string, id: string) => `https://x.com/${handle}/status/${id}`;

/** One page to items. DMs are messages to us; mentions and keyword posts are signals. */
export function pageItems(stream: XStream, page: XPage, now: Date): IntakeItem[] {
  const users = new Map(page.includes.users.map((u) => [u.id, u]));
  const out: IntakeItem[] = [];
  for (const post of page.data) {
    if (stream === "dms" && post.event_type && post.event_type !== "MessageCreate") continue;
    const user = users.get((stream === "dms" ? post.sender_id : post.author_id) ?? "");
    if (!user) continue;
    const handle = user.username.replace(/^@+/, "");
    const name = user.name?.trim() || `@${handle}`;
    const sentAt = post.created_at ? new Date(post.created_at) : now;
    const at = Number.isNaN(sentAt.getTime()) ? now : sentAt;
    const person = { handle, name };
    if (stream === "dms") {
      out.push({
        channel: "X",
        channelRef: `x:dm:${post.id}`,
        contactName: name,
        message: post.text,
        messages: [{ direction: "IN", body: post.text, externalId: `x:dm:${post.id}`, sentAt: at }],
        identities: [{ kind: "X", value: handle }],
        raw: { stream, id: post.id, ...person },
      });
      continue;
    }
    const url = postUrl(handle, post.id);
    out.push({
      channel: "X",
      channelRef: `x:post:${post.id}`,
      contactName: name,
      // A public post is a signal, not someone asking us: under any threshold (spec section 4:
      // 60 for "contacted us" is not earned, anonymous -30), so it is always Suggested.
      confidence: stream === "mentions" ? 40 : 30,
      evidence: [
        {
          url,
          title: stream === "mentions" ? `Mention by @${handle}` : `Post by @${handle}`,
          snippet: post.text,
          kind: "POST",
          capturedAt: at,
        },
      ],
      identities: [{ kind: "X", value: handle }],
      raw: { stream, id: post.id, url, ...person },
    });
  }
  return out;
}

/** The newest id on a page, to carry on from next run. */
export function pageNewestId(page: XPage): string | undefined {
  return page.data.reduce<string | undefined>((max, p) => newerId(max, p.id), undefined);
}
