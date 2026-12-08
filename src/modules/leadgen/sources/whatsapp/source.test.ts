import { describe, expect, it } from "vitest";

import { sourceDefinition } from "../registry";
import media from "./fixtures/message-media.json";
import status from "./fixtures/status.json";
import text from "./fixtures/message-text.json";
import { parse } from "./source";
import { insideReplyWindow, WHATSAPP_REPLY_WINDOW_HOURS } from "./window";

// E13-10 acceptance criteria, the pure parts:
// - inbound WhatsApp Cloud API messages (text, and media as a note of its type) become intake
//   items with the sender's phone, profile name and message id as channelRef;
// - the conversation is carried as messages (stored as LeadMessage rows by ingestLead);
// - status callbacks create nothing;
// - a reply is allowed inside the 24 hour window only;
// - setup steps (Meta app, number, callback URL, verify token) are on the source's admin entry.

const ctx = { organisationId: "org_1", config: {}, now: new Date("2026-12-03T09:00:00Z") };

describe("whatsapp parse", () => {
  it("a text message: phone, profile name, message id, the text and the WhatsApp id", () => {
    const [item, ...rest] = parse(text, ctx);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      channelRef: "wamid.HBgMMjYwOTcxMjM0NTY3FQIAEhgUM0VCMDRGQjI1MDhBQjNFNzY0MjMA",
      contactName: "Mwila Banda",
      phone: "+260971234567",
      email: "mwila@kitwe-mills.co.zm",
      identities: [{ kind: "WHATSAPP", value: "+260971234567" }],
    });
    expect(item!.message).toContain("we need fibre for our office in Kitwe");
    expect(item!.messages).toEqual([
      {
        direction: "IN",
        body: item!.message,
        externalId: item!.channelRef,
        sentAt: new Date(1796288400 * 1000),
      },
    ]);
  });

  it("media becomes a note of its type, with the caption or file name; a reaction is not a message", () => {
    const items = parse(media, ctx);
    expect(items.map((i) => [i.contactName, i.phone, i.message])).toEqual([
      ["Mwila Banda", "+260971234567", "[Photo] This is the building, three floors"],
      ["Chanda Phiri", "+260966000111", "[Document] site-survey-request.pdf"],
      ["Chanda Phiri", "+260966000111", "[Voice note]"],
    ]);
    expect(new Set(items.map((i) => i.channelRef)).size).toBe(3);
  });

  it("status callbacks (sent, delivered, read) create nothing", () => {
    expect(parse(status, ctx)).toEqual([]);
  });

  it("a sender with no profile name is left for intake to name; an unknown type is noted", () => {
    const payload = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba",
          changes: [
            {
              field: "messages",
              value: {
                messages: [
                  { from: "260955000222", id: "wamid.x1", timestamp: "1", type: "sticker" },
                ],
              },
            },
          ],
        },
      ],
    };
    const [item] = parse(payload, ctx);
    expect(item).toMatchObject({ contactName: null, phone: "+260955000222", message: "[Sticker]" });
  });

  it("refuses a payload that is not a WhatsApp Business delivery", () => {
    expect(() => parse({ object: "page", entry: [] }, ctx)).toThrow(/whatsapp/i);
    expect(() => parse("nonsense", ctx)).toThrow();
  });
});

describe("the 24 hour reply window", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

  it("allows a reply within 24 hours of the person's last message, and not after", () => {
    expect(WHATSAPP_REPLY_WINDOW_HOURS).toBe(24);
    expect(insideReplyWindow(hoursAgo(1), now)).toBe(true);
    expect(insideReplyWindow(hoursAgo(23.9), now)).toBe(true);
    expect(insideReplyWindow(hoursAgo(24.1), now)).toBe(false);
    expect(insideReplyWindow(null, now)).toBe(false);
  });
});

describe("whatsapp source definition", () => {
  it("is built, loads its parse, keeps its fixtures and says how to set it up", async () => {
    const def = sourceDefinition("whatsapp")!;
    expect(def.built).toBe(true);
    expect((await def.load!()).parse).toBe(parse);
    expect(Object.keys(def.fixtures).sort()).toEqual([
      "items",
      "message-media",
      "message-text",
      "status",
    ]);
    const steps = (def.setupSteps ?? []).join(" ");
    for (const word of [/Meta app/i, /number/i, /callback/i, /verify token/i]) {
      expect(steps).toMatch(word);
    }
  });
});
