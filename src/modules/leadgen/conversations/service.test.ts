import type { LeadChannel, MessageDirection } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  approvedTemplate,
  deliveryState,
  mayReply,
  repliedByRep,
  replyAddress,
  replyChannel,
  replyWindow,
} from "./service";
import { replySchema } from "./types";

// E13-47: the pure rules of the conversation panel.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const msg = (channel: LeadChannel, direction: MessageDirection, h: number) => ({
  channel,
  direction,
  sentAt: hoursAgo(h),
});

describe("replyChannel: the channel the person last used", () => {
  it("picks the channel of their latest message, whatever we sent since", () => {
    const thread = [msg("WHATSAPP", "IN", 30), msg("INSTAGRAM", "IN", 5), msg("EMAIL", "OUT", 1)];
    expect(replyChannel(thread, "WHATSAPP")).toBe("INSTAGRAM");
  });

  it("falls back to the channel the lead came in on, when it is a message channel", () => {
    expect(replyChannel([], "SMS")).toBe("SMS");
    expect(replyChannel([], "TENDER")).toBeNull();
  });

  it("ignores inbound messages on a channel no reply can go out on", () => {
    expect(replyChannel([msg("CHAT", "IN", 1)], "EMAIL")).toBe("EMAIL");
  });
});

describe("replyWindow", () => {
  const fill = { name: "Bwalya Mulenga", organisation: "Kafue Foods" };

  it("is open within 24 hours of their last WhatsApp message and says when it closes", () => {
    const w = replyWindow("WHATSAPP", [msg("WHATSAPP", "IN", 23)], NOW, fill);
    expect(w).toEqual({ open: true, closesAt: new Date(hoursAgo(23).getTime() + 24 * 3_600_000) });
  });

  it("is closed after 24 hours, explains why and offers the approved WhatsApp template", () => {
    const w = replyWindow("WHATSAPP", [msg("WHATSAPP", "IN", 25)], NOW, fill);
    expect(w.open).toBe(false);
    if (w.open) return;
    expect(w.reason).toMatch(/24 hours/);
    expect(w.template).toContain("Hello Bwalya");
    expect(w.template).toContain("Kafue Foods");
  });

  it("is closed on Messenger and Instagram after 24 hours with no template to offer", () => {
    for (const c of ["FACEBOOK", "INSTAGRAM"] as const) {
      const w = replyWindow(c, [msg(c, "IN", 48)], NOW, fill);
      expect(w).toMatchObject({ open: false, template: null });
    }
  });

  it("counts only their messages on that channel, not ours or another channel's", () => {
    const thread = [msg("WHATSAPP", "OUT", 1), msg("SMS", "IN", 1), msg("WHATSAPP", "IN", 30)];
    expect(replyWindow("WHATSAPP", thread, NOW, fill).open).toBe(false);
  });

  it("is closed on WhatsApp when they never wrote there", () => {
    expect(replyWindow("WHATSAPP", [], NOW, fill).open).toBe(false);
  });

  it("is always open on SMS and email", () => {
    expect(replyWindow("SMS", [msg("SMS", "IN", 500)], NOW)).toEqual({
      open: true,
      closesAt: null,
    });
    expect(replyWindow("EMAIL", [], NOW)).toEqual({ open: true, closesAt: null });
  });
});

describe("approvedTemplate", () => {
  it("greets without a name when there is none and names the organisation", () => {
    expect(approvedTemplate("WHATSAPP", { name: "", organisation: "Ndola Hardware" })).toMatch(
      /^Hello, this is Ndola Hardware\./,
    );
    expect(approvedTemplate("SMS", { name: "A", organisation: "B" })).toBeNull();
  });
});

describe("mayReply: only the lead's owner, managers and admins", () => {
  const lead = { ownerId: "u-owner" };
  it("lets the owner, a manager and an admin reply", () => {
    expect(mayReply({ id: "u-owner", role: "REP" }, lead)).toBe(true);
    expect(mayReply({ id: "u-m", role: "MANAGER" }, lead)).toBe(true);
    expect(mayReply({ id: "u-a", role: "ADMIN" }, lead)).toBe(true);
  });
  it("refuses another rep, a rep on an unassigned lead and read-only roles", () => {
    expect(mayReply({ id: "u-other", role: "REP" }, lead)).toBe(false);
    expect(mayReply({ id: "u-other", role: "REP" }, { ownerId: null })).toBe(false);
    expect(mayReply({ id: "u-owner", role: "READONLY" }, lead)).toBe(false);
    expect(mayReply({ id: "u-owner", role: "MARKETING" }, lead)).toBe(false);
  });
});

describe("replyAddress", () => {
  const lead = {
    email: "grace@example.zm",
    phone: "+260971000001",
    identities: [
      { kind: "MESSENGER" as const, value: "psid-1" },
      { kind: "WHATSAPP" as const, value: "+260971000002" },
    ],
  };
  it("uses the person's id on the channel, then the lead's phone or email", () => {
    expect(replyAddress("FACEBOOK", lead)).toBe("psid-1");
    expect(replyAddress("WHATSAPP", lead)).toBe("+260971000002");
    expect(replyAddress("SMS", lead)).toBe("+260971000001");
    expect(replyAddress("EMAIL", lead)).toBe("grace@example.zm");
    expect(replyAddress("INSTAGRAM", lead)).toBeNull();
  });
});

describe("delivery state and the bot stop", () => {
  it("shows a stored message as sent or failed", () => {
    expect(deliveryState("FAILED")).toBe("failed");
    expect(deliveryState("QUEUED")).toBe("sent");
    expect(deliveryState("DELIVERED")).toBe("sent");
  });

  it("a person's reply on the thread stops the bot; the automatic reply does not", () => {
    expect(repliedByRep([{ direction: "OUT", sentById: null }])).toBe(false);
    expect(repliedByRep([{ direction: "IN", sentById: null }])).toBe(false);
    expect(repliedByRep([{ direction: "OUT", sentById: "u1" }])).toBe(true);
  });
});

describe("replySchema", () => {
  it("refuses an empty reply unless the template is being sent", () => {
    expect(replySchema.safeParse({ leadId: "l1", body: "  " }).success).toBe(false);
    expect(replySchema.safeParse({ leadId: "l1", template: true }).success).toBe(true);
    expect(replySchema.safeParse({ leadId: "l1", body: "Hi" }).success).toBe(true);
  });
});
