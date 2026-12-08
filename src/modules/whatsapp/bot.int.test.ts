import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { DEFAULT_BOT, type BotConfig } from "./bot";
import { getBotSettings, runWhatsAppBot, saveBotSettings } from "./bot-store";

// The WhatsApp auto-reply bot: admins set it up; on the organisation's own number it answers a
// new message (welcome once a day, keyword rules, handover to a person) and its replies are kept
// in the contact's thread. Sending is a fake: no network.

const TAG = `wab${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PHONE = `+26097${String(Date.now()).slice(-7)}`;
// A Tuesday, 10:00 in Lusaka: open.
const AT = new Date("2026-12-08T08:00:00Z");

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let contactId: string;
const sent: { to: string; body: string }[] = [];
const send = async (to: string, body: string) => {
  sent.push({ to, body });
  return { id: `wamid.${sent.length}`, failed: false };
};

const BOT: BotConfig = {
  ...DEFAULT_BOT,
  enabled: true,
  welcome: "Welcome!",
  rules: [{ keywords: ["price"], reply: "Here are our prices." }],
  fallback: "",
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
  });
  contactId = (
    await org.db.contact.create({
      data: { accountId: account.id, firstName: "Mutale", lastName: "Phiri", phone: PHONE },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await org?.remove();
});

describe("WhatsApp bot", () => {
  it("is off by default and is for admins only", async () => {
    const view = await getBotSettings(admin);
    expect(view.config.enabled).toBe(false);
    expect(view.hasOwnNumber).toBe(false);
    await expect(getBotSettings(rep)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(saveBotSettings(rep, BOT)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses settings that make no sense", async () => {
    await expect(
      saveBotSettings(admin, { ...BOT, rules: [{ keywords: [], reply: "x" }] }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("saves, audited", async () => {
    await saveBotSettings(admin, BOT);
    expect((await getBotSettings(admin)).config).toEqual(BOT);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Organisation", entityId: org.id, actorId: admin.id },
      orderBy: { createdAt: "desc" },
    });
    expect(JSON.stringify(audit?.after)).toContain("Here are our prices.");
  });

  it("stays quiet without the organisation's own number", async () => {
    const out = await runWhatsAppBot(org.id, { from: PHONE, body: "price", at: AT }, { send });
    expect(out).toEqual({ replied: false, reason: "NO_NUMBER" });
    expect(sent).toHaveLength(0);
  });

  it("answers on the own number: welcome and rule first, rule only after, kept in the thread", async () => {
    await org.db.channelConnection.create({
      data: {
        provider: "WHATSAPP",
        externalAccountId: `${TAG}-waba`,
        phoneNumberId: `${TAG}-phone`,
        status: "CONNECTED",
      },
    });
    const first = await runWhatsAppBot(org.id, { from: PHONE, body: "price?", at: AT }, { send });
    expect(first).toMatchObject({ replied: true, reason: "RULE", messageId: "wamid.1" });
    expect(sent[0]).toEqual({ to: PHONE, body: "Welcome!\n\nHere are our prices." });

    const again = await runWhatsAppBot(org.id, { from: PHONE, body: "price", at: AT }, { send });
    expect(again).toMatchObject({ replied: true, reason: "RULE" });
    expect(sent[1]!.body).toBe("Here are our prices.");

    const quiet = await runWhatsAppBot(
      org.id,
      { from: PHONE, body: "ok thanks", at: AT },
      { send },
    );
    expect(quiet).toEqual({ replied: false, reason: "QUIET" });

    const thread = await org.db.engagementEvent.findMany({
      where: { contactId, type: "WHATSAPP" },
      orderBy: { occurredAt: "asc" },
    });
    expect(thread.map((e) => e.body)).toEqual([
      "Welcome!\n\nHere are our prices.",
      "Here are our prices.",
    ]);
    expect(thread[0]!.meta).toMatchObject({ direction: "OUT", bot: true, messageId: "wamid.1" });
  });

  it("hands the chat to a person and then stays quiet", async () => {
    const out = await runWhatsAppBot(
      org.id,
      { from: PHONE, body: "I want an agent", at: AT },
      { send },
    );
    expect(out).toMatchObject({ replied: true, reason: "HANDOVER" });
    expect(await runWhatsAppBot(org.id, { from: PHONE, body: "price", at: AT }, { send })).toEqual({
      replied: false,
      reason: "QUIET",
    });
  });

  it("never answers STOP and is silent when switched off", async () => {
    expect(
      await runWhatsAppBot(org.id, { from: "+260955111222", body: "STOP", at: AT }, { send }),
    ).toEqual({ replied: false, reason: "OPTED_OUT" });
    await saveBotSettings(admin, { ...BOT, enabled: false });
    expect(
      await runWhatsAppBot(org.id, { from: "+260955111222", body: "price", at: AT }, { send }),
    ).toEqual({ replied: false, reason: "OFF" });
  });
});
