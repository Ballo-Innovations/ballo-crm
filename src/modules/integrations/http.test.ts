import { describe, expect, it } from "vitest";

import { createFetchHttpClient } from "./http";
import { IntegrationError } from "./service";

function respond(status: number, text: string) {
  return async () => new Response(text, { status });
}

describe("createFetchHttpClient", () => {
  it("sends JSON and parses a JSON reply", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const http = createFetchHttpClient(async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify({ id: "1" }), { status: 201 });
    });
    const res = await http({
      method: "POST",
      url: "http://x/sms",
      body: { a: 1 },
      headers: { "x-api-key": "k" },
    });
    expect(res).toEqual({ status: 201, body: { id: "1" } });
    expect(seen?.init.method).toBe("POST");
    expect(seen?.init.body).toBe('{"a":1}');
    expect(seen?.init.headers).toMatchObject({
      "content-type": "application/json",
      "x-api-key": "k",
    });
  });

  it("returns non-JSON text and empty bodies without throwing", async () => {
    expect(
      await createFetchHttpClient(respond(502, "Bad gateway"))({ method: "GET", url: "u" }),
    ).toEqual({
      status: 502,
      body: { text: "Bad gateway" },
    });
    expect(await createFetchHttpClient(respond(200, ""))({ method: "GET", url: "u" })).toEqual({
      status: 200,
      body: null,
    });
  });

  it("rejects with TIMEOUT when the server does not answer in time", async () => {
    const http = createFetchHttpClient(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    await expect(http({ method: "GET", url: "u", timeoutMs: 5 })).rejects.toMatchObject({
      code: "TIMEOUT",
    });
  });

  it("rejects with NETWORK on a connection error", async () => {
    const http = createFetchHttpClient(async () => {
      throw new TypeError("fetch failed");
    });
    const err = await http({ method: "GET", url: "u" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IntegrationError);
    expect(err).toMatchObject({ code: "NETWORK", message: "fetch failed" });
  });
});
