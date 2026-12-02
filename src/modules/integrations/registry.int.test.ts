import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getAdapter, type RegistryConfig } from "./registry";
import { IntegrationError } from "./service";
import type { HttpClient } from "./types";

// E9-01 against a real database: every adapter call, including failures, writes an
// IntegrationLog row. HTTP is faked; the log writer is the real Prisma one.
const TAG = `il${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
});

afterAll(async () => {
  await org.remove();
});

describe("IntegrationLog rows", () => {
  it("a successful call writes an OK row", async () => {
    const http: HttpClient = async () => ({ status: 200, body: { callId: `${TAG}-call` } });
    const res = await getAdapter("telephony", { config, http, organisationId: org.id }).call(
      "+260971234567",
      TAG,
    );

    expect(res.ok).toBe(true);
    expect(res.logId).not.toBeNull();
    const row = await org.db.integrationLog.findUniqueOrThrow({
      where: { id: res.logId as string },
    });
    expect(row).toMatchObject({ adapter: "TELEPHONY", direction: "OUT", status: "OK" });
    expect(row.payload).toMatchObject({
      op: "call",
      provider: "mock",
      request: { to: "+260971234567", from: TAG },
      response: { callId: `${TAG}-call` },
    });
  });

  it("a failed call writes a FAILED row and does not throw", async () => {
    const http: HttpClient = async () => {
      throw new IntegrationError("TIMEOUT", "No response within 10000 ms.");
    };
    const res = await getAdapter("sms", { config, http, organisationId: org.id }).send(
      "+260971234567",
      TAG,
    );

    expect(res).toMatchObject({ ok: false, error: { code: "TIMEOUT" } });
    const row = await org.db.integrationLog.findUniqueOrThrow({
      where: { id: res.logId as string },
    });
    expect(row).toMatchObject({ adapter: "SMS", direction: "OUT", status: "FAILED" });
    expect(row.payload).toMatchObject({ error: { code: "TIMEOUT" }, request: { body: TAG } });
  });
});
