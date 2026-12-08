import { describe, expect, it } from "vitest";

import { sourceDefinition } from "../registry";
import type { ResolveContext } from "../types";
import echoReceipts from "./fixtures/echo-receipts.json";
import message from "./fixtures/message.json";
import { parse, resolve } from "./source";

// E13-11 acceptance criteria for Instagram DMs, the pure parts: Instagram messages (story replies
// and message requests included) become intake items with the sender id as an INSTAGRAM identity
// and the message id as channelRef; Suggested with no email or phone; a phone written in the
// message is picked up; echoes and read receipts create nothing; the profile name when shared.

const ctx = { organisationId: "org_1", config: {}, now: new Date("2026-12-03T09:00:00Z") };

describe("instagram-dm parse", () => {
  it("a story reply and a message request, each with its sender and message id", () => {
    const items = parse(message, ctx);
    expect(items.map((i) => [i.channel, i.identities, i.message])).toEqual([
      [
        "INSTAGRAM",
        [{ kind: "INSTAGRAM", value: "1029384756473829" }],
        "[Story reply] Mwapoleni! How much for business fibre in Ndola?",
      ],
      [
        "INSTAGRAM",
        [{ kind: "INSTAGRAM", value: "5647382910564738" }],
        "Hi, message request: do you do CCTV for shops? Call me on +260 966 112 233",
      ],
    ]);
    expect(items[0]).toMatchObject({ sourceKey: "instagram-dm", contactName: null, phone: null });
    expect(items[0]!.confidence).toBeLessThan(40);
    expect(items[1]).toMatchObject({ phone: "+260966112233", confidence: null });
    expect(new Set(items.map((i) => i.channelRef)).size).toBe(2);
  });

  it("echoes of our replies and read receipts create nothing", () => {
    expect(parse(echoReceipts, ctx)).toEqual([]);
  });
});

describe("instagram-dm profile lookup", () => {
  const rctx = (profile: Record<string, unknown> | null): ResolveContext => ({
    ...ctx,
    mode: "live",
    graph: async (provider, path, query) =>
      provider === "INSTAGRAM" && query?.fields === "name,username" && path.startsWith("/")
        ? profile
        : null,
  });

  it("uses the profile name, else the username, else leaves it unknown", async () => {
    const items = parse(message, ctx);
    expect(
      (await resolve(items, rctx({ name: "Natasha Mwale" }))).map((i) => i.contactName),
    ).toEqual(["Natasha Mwale", "Natasha Mwale"]);
    expect(
      (await resolve(items, rctx({ username: "ndola_shops" }))).map((i) => i.contactName),
    ).toEqual(["ndola_shops", "ndola_shops"]);
    expect((await resolve(items, rctx(null))).map((i) => i.contactName)).toEqual([null, null]);
  });
});

describe("instagram-dm source definition", () => {
  it("is built, loads its parse and resolve, and keeps its fixtures", async () => {
    const def = sourceDefinition("instagram-dm")!;
    expect(def.built).toBe(true);
    const mod = await def.load!();
    expect(mod.parse).toBe(parse);
    expect(mod.resolve).toBe(resolve);
    expect(Object.keys(def.fixtures).sort()).toEqual(["echo-receipts", "items", "message"]);
  });
});
