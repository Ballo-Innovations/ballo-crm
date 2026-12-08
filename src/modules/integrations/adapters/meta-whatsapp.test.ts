import { describe, expect, it, vi } from "vitest";

import type { HttpClient, WhatsAppAdapter } from "../types";
import { OwnNumberWhatsAppAdapter } from "./meta-whatsapp";

const msg = { to: "+260 97 1234567", title: "Quote", body: "Your quote is ready." };

function setup(http: HttpClient, own = true) {
  const fallback: WhatsAppAdapter = {
    send: vi.fn(async () => ({ id: "ballo-1", status: "QUEUED" as const })),
  };
  const adapter = new OwnNumberWhatsAppAdapter({
    fallback,
    sender: async () => (own ? { phoneNumberId: "555", accessToken: "tok" } : null),
    http,
    graphUrl: "https://graph.facebook.com/v21.0/",
  });
  return { adapter, fallback };
}

describe("OwnNumberWhatsAppAdapter", () => {
  it("sends from the organisation's own number through the Cloud API", async () => {
    const http = vi.fn<HttpClient>(async () => ({
      status: 200,
      body: { messages: [{ id: "wamid.9" }] },
    }));
    const { adapter, fallback } = setup(http);
    await expect(adapter.send(msg)).resolves.toEqual({ id: "wamid.9", status: "SENT" });
    expect(http).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "https://graph.facebook.com/v21.0/555/messages",
        headers: { authorization: "Bearer tok" },
        body: expect.objectContaining({ to: "260971234567", type: "text" }),
      }),
    );
    expect(fallback.send).not.toHaveBeenCalled();
  });

  it("uses Ballo's shared number when the organisation has none", async () => {
    const http = vi.fn<HttpClient>();
    const { adapter, fallback } = setup(http, false);
    await expect(adapter.send(msg)).resolves.toEqual({ id: "ballo-1", status: "QUEUED" });
    expect(http).not.toHaveBeenCalled();
    expect(fallback.send).toHaveBeenCalledWith(msg);
  });

  it("falls back to the templated shared sender outside the 24-hour window", async () => {
    const http = vi.fn<HttpClient>(async () => ({
      status: 400,
      body: { error: { code: 131047, message: "Re-engagement message" } },
    }));
    const { adapter, fallback } = setup(http);
    await expect(adapter.send(msg)).resolves.toEqual({ id: "ballo-1", status: "QUEUED" });
    expect(fallback.send).toHaveBeenCalledOnce();
  });

  it("reports any other refusal with Meta's reason", async () => {
    const http = vi.fn<HttpClient>(async () => ({
      status: 401,
      body: { error: { code: 190, message: "Access token has expired" } },
    }));
    const { adapter, fallback } = setup(http);
    await expect(adapter.send(msg)).rejects.toThrow("Access token has expired");
    expect(fallback.send).not.toHaveBeenCalled();
  });
});
