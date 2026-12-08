import { describe, expect, it } from "vitest";

import type { ResolveContext } from "../types";
import { sourceDefinition } from "../registry";
import contactDetails from "./fixtures/contact-details.json";
import echoReceipts from "./fixtures/echo-receipts.json";
import message from "./fixtures/message.json";
import { parse, resolve } from "./source";

// E13-11 acceptance criteria for Facebook Messenger, the pure parts:
// - Page messages become intake items with the sender id as the reference to the person
//   (a MESSENGER identity) and the message id as channelRef;
// - with no email or phone yet the lead is Suggested (a low confidence), later messages join the
//   same lead through the sender id; an email or phone written in a message is picked up;
// - echoes of our own replies and delivery or read receipts create nothing;
// - the sender's name is read through the profile lookup when permitted, left Unknown when not.

const ctx = { organisationId: "org_1", config: {}, now: new Date("2026-12-03T09:00:00Z") };
const PSID = "6512398745632101";

describe("facebook-messenger parse", () => {
  it("each message: the sender id as a MESSENGER identity, the message id, Suggested", () => {
    const items = parse(message, ctx);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      channel: "FACEBOOK",
      sourceKey: "facebook-messenger",
      channelRef: "m_AbC1dEf2GhI3jKl4MnO5pQr6StU7vWx8YzA9bCd0EfG1hIj2KlM3nOp4QrS5tUv6WxY7zA",
      contactName: null,
      email: null,
      phone: null,
      message: "Muli bwanji, do you install internet for lodges in Livingstone?",
      identities: [{ kind: "MESSENGER", value: PSID }],
    });
    expect(items[0]!.confidence).toBeLessThan(40);
    expect(items[1]).toMatchObject({ message: "[Photo]", identities: [{ value: PSID }] });
    expect(items[0]!.messages).toEqual([
      {
        direction: "IN",
        body: items[0]!.message,
        externalId: items[0]!.channelRef,
        sentAt: new Date(1796288400000),
      },
    ]);
  });

  it("an email or phone written in a message is picked up, and the lead need not wait", () => {
    const [item] = parse(contactDetails, ctx);
    expect(item).toMatchObject({
      email: "bupe.lungu@zambezi-lodge.co.zm",
      phone: "+260977456789",
      confidence: null,
    });
  });

  it("echoes of our replies, delivery and read receipts and reactions create nothing", () => {
    expect(parse(echoReceipts, ctx)).toEqual([]);
  });

  it("refuses a payload that is not a Page delivery", () => {
    expect(() => parse({ object: "instagram", entry: [] }, ctx)).toThrow(/page/);
  });
});

describe("facebook-messenger profile lookup", () => {
  const lookups: string[] = [];
  const rctx = (profile: Record<string, unknown> | null): ResolveContext => ({
    ...ctx,
    mode: "live",
    graph: async (provider, path, query) => {
      lookups.push(`${provider} ${path} ${query?.fields}`);
      return profile;
    },
  });

  it("names the sender from their profile when they share it, looking each sender up once", async () => {
    lookups.length = 0;
    const items = await resolve(
      parse(message, ctx),
      rctx({ first_name: "Bupe", last_name: "Lungu" }),
    );
    expect(items.map((i) => i.contactName)).toEqual(["Bupe Lungu", "Bupe Lungu"]);
    expect(lookups).toEqual([`FACEBOOK /${PSID} first_name,last_name`]);
  });

  it("leaves the name unknown when the profile is not shared", async () => {
    const items = await resolve(parse(message, ctx), rctx(null));
    expect(items.map((i) => i.contactName)).toEqual([null, null]);
  });
});

describe("facebook-messenger source definition", () => {
  it("is built, loads its parse and resolve, and keeps its fixtures", async () => {
    const def = sourceDefinition("facebook-messenger")!;
    expect(def.built).toBe(true);
    const mod = await def.load!();
    expect(mod.parse).toBe(parse);
    expect(mod.resolve).toBe(resolve);
    expect(Object.keys(def.fixtures).sort()).toEqual([
      "contact-details",
      "echo-receipts",
      "items",
      "message",
    ]);
    expect(def.setupSteps?.join(" ")).toMatch(/callback/i);
  });
});
