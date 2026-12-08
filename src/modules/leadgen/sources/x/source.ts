// leadgen source `x` (E13-25): one run. Reads direct messages, mentions and keyword posts in
// that order, each from its last seen id, and saves the new last seen ids on the organisation's
// LeadSource row (config.cursor). A rate-limit answer ends the run cleanly with what was read so
// far; the stream it stopped on carries on from its old id next run.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { IntakeItem } from "@/modules/pipeline/intake/types";

import { connectionToken } from "../../channels/store";
import type { SourceContext, SourceRunner } from "../types";
import { liveXClient, mockXClient, type XClient } from "./client";
import {
  pageItems,
  pageNewestId,
  searchQuery,
  X_STREAMS,
  type XConfig,
  type XCursor,
} from "./service";

export const NOT_SET_UP = "X is not set up: connect the company's X account first.";

/** The client for this run, or null when the organisation has no X account connected. */
export type XClientFactory = (
  ctx: SourceContext<XConfig>,
) => Promise<{ client: XClient; accountId: string } | null>;

export const defaultClient: XClientFactory = async (ctx) => {
  if (ctx.mode === "mock") return { client: mockXClient(ctx.fixtures.items), accountId: "mock" };
  const conn = await connectionToken(ctx.organisationId, "X");
  if (!conn) return null;
  return { client: liveXClient(conn.token.accessToken), accountId: conn.externalAccountId };
};

export function xRunner(factory: XClientFactory = defaultClient): SourceRunner<XConfig> {
  return async (ctx) => {
    const made = await factory(ctx);
    if (!made) throw new Error(NOT_SET_UP);
    const cursor: XCursor = { ...ctx.config.cursor };
    const items: IntakeItem[] = [];
    for (const stream of X_STREAMS) {
      const query = stream === "search" ? searchQuery(ctx.config.keywords) : undefined;
      if (stream === "search" && !query) continue;
      const res = await made.client.page({
        stream,
        sinceId: cursor[stream],
        query: query ?? undefined,
        accountId: made.accountId,
      });
      if (!res.ok) break;
      items.push(...pageItems(stream, res.page, ctx.now));
      const newest = pageNewestId(res.page);
      if (newest) cursor[stream] = newest;
    }
    const row = await ctx.db.leadSource.findFirst({
      where: { key: "x" },
      select: { config: true },
    });
    const config = (row?.config ?? {}) as Prisma.JsonObject;
    await ctx.db.leadSource.updateMany({
      where: { key: "x" },
      data: { config: { ...config, cursor } as Prisma.InputJsonObject },
    });
    return items;
  };
}

export const run = xRunner();
