import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { getAdapter, type RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, OutboundEmail } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  ResetTokenError,
  checkResetToken,
  createResetLimiters,
  requestPasswordReset,
  resetPassword,
} from "./mutations";
import { hashResetToken } from "./service";

// Self-service password reset against a real database. Email goes through the real registry
// with faked HTTP, so the IntegrationLog rows are real (as contracts' send-for-signature).
const TAG = `pr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-02T10:00:00Z");
const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};

let org: TestOrg;
let email: string;
let userId: string;
const outbox: OutboundEmail[] = [];

const http: HttpClient = async (req) => {
  // Plain-text emails go out in the branded HTML layout (#270), so the link is in htmlBody.
  const body = req.body as {
    recipients?: string[];
    subject?: string;
    message?: string;
    htmlBody?: string;
  };
  outbox.push({
    to: String(body.recipients?.[0]),
    subject: String(body.subject),
    text: String(body.message ?? body.htmlBody),
  });
  return { status: 200, body: { messageId: `${TAG}-${outbox.length}` } };
};
const sender = (organisationId: string) => getAdapter("email", { organisationId, config, http });

let ipCounter = 0;
/** Fresh limiters and caller address per call, unless a test is about the limit itself. */
const request = (address: string, now = NOW) =>
  requestPasswordReset(
    { email: address },
    { now, email: sender, limiters: createResetLimiters(), ip: `10.0.0.${++ipCounter}` },
  );

const tokenFrom = (msg: OutboundEmail | undefined) => {
  const m = /\/reset-password\/([A-Za-z0-9_-]+)/.exec(msg?.text ?? "");
  if (!m) throw new Error("no reset link in the email");
  return m[1]!;
};
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as ResetTokenError;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  const u = await org.user("rep", "REP");
  email = u.email;
  userId = u.id;
});

afterAll(async () => {
  await db.passwordResetToken.deleteMany({
    where: { user: { email: { startsWith: `${TAG}-` } } },
  });
  await org.remove();
});

describe("requestPasswordReset", () => {
  it("answers the same for an unknown email and sends nothing", async () => {
    const before = outbox.length;
    const known = await request(email);
    const unknown = await request(`${TAG}-nobody@test.local`);
    expect(unknown).toEqual({ status: "sent" });
    expect(known).toEqual(unknown);
    expect(outbox.length).toBe(before + 1);
  });

  it("sends nothing to a deactivated member, with the same answer", async () => {
    const off = await org.user("off", "REP");
    await db.membership.updateMany({ where: { userId: off.id }, data: { active: false } });
    const before = outbox.length;
    expect(await request(off.email)).toEqual({ status: "sent" });
    expect(outbox.length).toBe(before);
    expect(await db.passwordResetToken.count({ where: { userId: off.id } })).toBe(0);
  });

  it("stores only the hash of a 30-minute token, emails the link and logs it", async () => {
    await request(email.toUpperCase());
    const msg = outbox.at(-1)!;
    expect(msg.to).toBe(email);
    const token = tokenFrom(msg);
    const row = await db.passwordResetToken.findUniqueOrThrow({
      where: { tokenHash: hashResetToken(token) },
    });
    expect(row.userId).toBe(userId);
    expect(row.expiresAt.getTime() - NOW.getTime()).toBe(30 * 60_000);
    const stored = await db.passwordResetToken.findMany({ where: { userId } });
    expect(stored.every((r) => r.tokenHash !== token)).toBe(true);
    const logs = await org.db.integrationLog.findMany({ where: { adapter: "EMAIL" } });
    expect(logs.some((l) => JSON.stringify(l.payload).includes(token))).toBe(true);
  });

  it("rate-limits per email, also for an address with no account", async () => {
    const limiters = createResetLimiters();
    const run = (address: string, ip: string) =>
      requestPasswordReset({ email: address }, { now: NOW, email: sender, limiters, ip });
    const ghost = `${TAG}-ghost@test.local`;
    for (let i = 0; i < 3; i++) expect((await run(ghost, `10.1.0.${i}`)).status).toBe("sent");
    expect((await run(ghost, "10.1.0.9")).status).toBe("rate_limited");
  });

  it("rate-limits per caller address across emails", async () => {
    const limiters = createResetLimiters();
    const run = (i: number) =>
      requestPasswordReset(
        { email: `${TAG}-x${i}@test.local` },
        { now: NOW, email: sender, limiters, ip: "10.2.0.1" },
      );
    for (let i = 0; i < 10; i++) expect((await run(i)).status).toBe("sent");
    expect((await run(99)).status).toBe("rate_limited");
  });
});

describe("resetPassword", () => {
  it("changes the password, works once, closes other links and is audited", async () => {
    await request(email);
    const first = tokenFrom(outbox.at(-1));
    await request(email);
    const second = tokenFrom(outbox.at(-1));
    expect(await checkResetToken(first, NOW)).toBe("valid");

    await resetPassword(
      { token: second, password: "a-brand-new-pass", confirm: "a-brand-new-pass" },
      NOW,
    );
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(await verifyPassword("a-brand-new-pass", user.password)).toBe(true);

    expect(await checkResetToken(second, NOW)).toBe("used");
    expect(await checkResetToken(first, NOW)).toBe("used");
    const again = await caught(
      resetPassword({ token: second, password: "another-pass-1", confirm: "another-pass-1" }, NOW),
    );
    expect(again).toBeInstanceOf(ResetTokenError);
    expect(again.state).toBe("used");
    const after = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(await verifyPassword("a-brand-new-pass", after.password)).toBe(true);

    const audit = await org.db.auditLog.findFirst({
      where: { entity: "User", entityId: userId, action: "UPDATE", actorId: null },
    });
    expect(audit).not.toBeNull();
  });

  it("refuses an expired link", async () => {
    await request(email);
    const token = tokenFrom(outbox.at(-1));
    const later = new Date(NOW.getTime() + 30 * 60_000);
    expect(await checkResetToken(token, later)).toBe("expired");
    const err = await caught(
      resetPassword({ token, password: "too-late-pass", confirm: "too-late-pass" }, later),
    );
    expect(err.state).toBe("expired");
  });

  it("refuses an unknown token", async () => {
    expect(await checkResetToken("not-a-real-token", NOW)).toBe("invalid");
    const err = await caught(
      resetPassword(
        { token: "not-a-real-token", password: "whatever-pass", confirm: "whatever-pass" },
        NOW,
      ),
    );
    expect(err.state).toBe("invalid");
  });

  it("uses the app's password rules and needs a matching confirmation", async () => {
    await request(email);
    const token = tokenFrom(outbox.at(-1));
    const short = await caught(resetPassword({ token, password: "short", confirm: "short" }, NOW));
    expect(short.fields?.password).toBe("Use at least 10 characters.");
    const mismatch = await caught(
      resetPassword({ token, password: "long-enough-1", confirm: "long-enough-2" }, NOW),
    );
    expect(mismatch.fields?.confirm).toBe("The two passwords don't match.");
    expect(await checkResetToken(token, NOW)).toBe("valid");
  });
});
