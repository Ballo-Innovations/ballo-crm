// leadgen module - the read-only Graph API access a webhook source's `resolve` gets (E13-11):
// a GET with the organisation's connected account token. In mock mode, with no connected
// account, or when Meta refuses or fails, the answer is null; it never throws, so a lookup can
// never stop a lead from being saved.

import "server-only";

import type { ChannelProvider } from "@prisma/client";

import { getEnv } from "@/lib/env";
import { createFetchHttpClient } from "@/modules/integrations/http";
import type { HttpClient } from "@/modules/integrations/types";

import { connectionToken } from "../channels/store";
import type { ResolveContext } from "../sources/types";

const DEFAULT_GRAPH_URL = "https://graph.facebook.com/v21.0";

export type GraphReader = ResolveContext["graph"];

/** The organisation's Graph reader. `http` and `graphUrl` are replaceable for tests. */
export function graphReader(
  organisationId: string,
  opts: { mode: "mock" | "live"; http?: HttpClient; graphUrl?: string },
): GraphReader {
  return async (provider: ChannelProvider, path: string, query: Record<string, string> = {}) => {
    if (opts.mode === "mock") return null;
    try {
      const connection = await connectionToken(organisationId, provider);
      if (!connection) return null;
      const base = (opts.graphUrl ?? getEnv().META_GRAPH_URL ?? DEFAULT_GRAPH_URL).replace(
        /\/+$/,
        "",
      );
      const url = new URL(base + path);
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
      url.searchParams.set("access_token", connection.token.accessToken);
      const res = await (opts.http ?? createFetchHttpClient())({
        method: "GET",
        url: url.toString(),
      });
      if (res.status < 200 || res.status >= 300) return null;
      const body = res.body;
      return typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
}
