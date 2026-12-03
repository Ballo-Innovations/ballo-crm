import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as balloadsPost } from "@/app/api/v1/webhooks/balloads/route";
import { POST as emailPost } from "@/app/api/v1/webhooks/email/inbound/route";
import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { signPayload } from "../email-inbound/service";
import { signWebhookBody } from "../service";
import { generateWebhookSecret } from "./mutations";
import { acceptedWebhookSecrets, listWebhookSecrets, type WebhookSecretConfig } from "./queries";
import { ROTATION_OVERLAP_HOURS } from "./types";

// E12-19 acceptance criteria, through the real routes and a real database:
// - each organisation has its own secret for the inbound email and BalloAds webhooks, made in
//   Settings, shown once and stored so it cannot be read back;
// - a request for ?org=<slug> is verified with that organisation's secret only, so A's secret
//   never verifies a request for B;
// - a rotation keeps the old secret valid for the stated overlap;
// - an unknown slug and a bad signature still answer 401 alike;
// - migration path: an organisation without its own secret is still verified with the
//   environment-wide one, until it makes its own.

const TAG = `ws${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ENV_EMAIL = `${TAG}-env-email`;
const ENV_BALLOADS = `${TAG}-env-balloads`;
const MESSAGE_ID = `sms_${TAG}`;
const HOUR = 3_600_000;

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
const saved: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const k of ["EMAIL_WEBHOOK_SECRET", "BALLOADS_WEBHOOK_SECRET", "WEBHOOK_ENCRYPTION_KEY"]) {
    saved[k] = process.env[k];
  }
  process.env.EMAIL_WEBHOOK_SECRET = ENV_EMAIL;
  process.env.BALLOADS_WEBHOOK_SECRET = ENV_BALLOADS;
  process.env.WEBHOOK_ENCRYPTION_KEY = `${TAG}-encryption-key-of-at-least-32-chars`;
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  // A sent an SMS: a delivery receipt for it names only the message id.
  const account = await a.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: adminA.id },
  });
  await a.db.engagementEvent.create({
    data: {
      accountId: account.id,
      type: "SMS",
      title: "SMS sent",
      meta: { messageId: MESSAGE_ID, provider: "balloads", status: "QUEUED" },
    },
  });
}, 120_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await b?.remove();
  await a?.remove();
});

/** A signed call to the email webhook. `{}` is a valid signature on an invalid body: 400. */
async function email(slug: string, secret: string, body = "{}") {
  const res = await emailPost(
    new Request(`http://app.test/api/v1/webhooks/email/inbound?org=${slug}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-signature": signPayload(secret, body),
        "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.0.1`,
      },
    }),
  );
  return { status: res.status, body: (await res.json()) as unknown };
}

/** A signed call to the BalloAds webhook; without a slug when `slug` is null. */
async function balloads(slug: string | null, secret: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const query = slug ? `?org=${slug}` : "";
  const res = await balloadsPost(
    new Request(`http://app.test/api/v1/webhooks/balloads${query}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-balloads-signature": `sha256=${signWebhookBody(body, secret)}`,
      },
    }),
  );
  return { status: res.status, body: (await res.json()) as unknown };
}

const receipt = {
  event: "sms.status",
  id: MESSAGE_ID,
  status: "SENT",
  occurredAt: "2026-12-03T08:00:00.000Z",
};

const UNAUTHENTICATED = {
  status: 401,
  body: { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
};

describe("before an organisation makes its own secret (migration path)", () => {
  it("the environment-wide secrets still verify its calls, so a deploy breaks nothing", async () => {
    expect((await email(a.slug, ENV_EMAIL)).status).toBe(400);
    expect((await balloads(a.slug, ENV_BALLOADS, { event: "nonsense" })).status).toBe(400);
    expect(await listWebhookSecrets(adminA)).toMatchObject({
      canGenerate: true,
      webhooks: [
        { kind: "EMAIL_INBOUND", source: "environment" },
        { kind: "BALLOADS", source: "environment" },
      ],
    });
  });
});

describe("making an organisation's own secret", () => {
  let secretA = "";

  it("only an admin can make one", async () => {
    const manager = await a.user("manager", "MANAGER");
    await expect(generateWebhookSecret(manager, { kind: "EMAIL_INBOUND" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("is refused with a plain message when the server has no encryption key", async () => {
    const config: WebhookSecretConfig = {
      key: undefined,
      fallback: { EMAIL_INBOUND: ENV_EMAIL, BALLOADS: ENV_BALLOADS },
      appUrl: "http://app.test",
    };
    await expect(
      generateWebhookSecret(adminA, { kind: "EMAIL_INBOUND" }, { config }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await a.db.webhookSecret.count()).toBe(0);
  });

  it("is shown once and stored so it cannot be read back; the audit row has no secret", async () => {
    const made = await generateWebhookSecret(adminA, { kind: "EMAIL_INBOUND" });
    secretA = made.secret;
    expect(secretA).toMatch(/^whsec_/);
    const row = await a.db.webhookSecret.findFirstOrThrow({ where: { kind: "EMAIL_INBOUND" } });
    expect(row.secret).not.toContain(secretA);
    expect(row.previousSecret).toBeNull();
    const audit = await a.db.auditLog.findFirstOrThrow({
      where: { entity: "WebhookSecret", entityId: row.id },
    });
    expect(audit).toMatchObject({ actorId: adminA.id, action: "CREATE" });
    expect(JSON.stringify(audit)).not.toContain(secretA);
    expect(JSON.stringify(audit)).not.toContain(row.secret);
    const listed = await listWebhookSecrets(adminA);
    expect(JSON.stringify(listed)).not.toContain(secretA);
    expect(listed.webhooks[0]).toMatchObject({ source: "own", readable: true });
    expect(listed.webhooks[1]).toMatchObject({ source: "environment" });
  });

  it("then verifies A's calls, and the environment-wide secret no longer does", async () => {
    expect((await email(a.slug, secretA)).status).toBe(400);
    expect(await email(a.slug, ENV_EMAIL)).toEqual(UNAUTHENTICATED);
  });

  it("never verifies a call for another organisation, which keeps its own path", async () => {
    expect(await email(b.slug, secretA)).toEqual(UNAUTHENTICATED);
    expect((await email(b.slug, ENV_EMAIL)).status).toBe(400);
  });

  it("an unknown slug and a bad signature answer 401 alike", async () => {
    expect(await email(`${TAG}-nobody`, secretA)).toEqual(UNAUTHENTICATED);
    expect(await email(a.slug, "not-the-secret")).toEqual(UNAUTHENTICATED);
  });
});

describe("rotating a secret", () => {
  it(`keeps the replaced secret valid for ${ROTATION_OVERLAP_HOURS} hours, then not`, async () => {
    const first = await generateWebhookSecret(adminB, { kind: "EMAIL_INBOUND" });
    const second = await generateWebhookSecret(adminB, { kind: "EMAIL_INBOUND" });
    expect(second.secret).not.toBe(first.secret);
    expect(second.previousValidUntil).not.toBeNull();
    expect((await email(b.slug, first.secret)).status).toBe(400);
    expect((await email(b.slug, second.secret)).status).toBe(400);

    const later = new Date(Date.now() + ROTATION_OVERLAP_HOURS * HOUR + 60_000);
    expect(await acceptedWebhookSecrets(b.id, "EMAIL_INBOUND", { now: later })).toEqual([
      second.secret,
    ]);
    const audit = await b.db.auditLog.findMany({
      where: { entity: "WebhookSecret" },
      orderBy: { at: "asc" },
    });
    expect(audit.map((x) => x.action)).toEqual(["CREATE", "UPDATE"]);
    expect(JSON.stringify(audit)).not.toContain(first.secret);
    expect(JSON.stringify(audit)).not.toContain(second.secret);
  });

  it("can stop the replaced secret at once, for a leaked one", async () => {
    const before = await generateWebhookSecret(adminB, { kind: "EMAIL_INBOUND" });
    const after = await generateWebhookSecret(adminB, {
      kind: "EMAIL_INBOUND",
      keepPrevious: false,
    });
    expect(after.previousValidUntil).toBeNull();
    expect(await email(b.slug, before.secret)).toEqual(UNAUTHENTICATED);
    expect((await email(b.slug, after.secret)).status).toBe(400);
  });
});

describe("BalloAds webhook", () => {
  it("with a slug, only that organisation's own secret verifies once it has one", async () => {
    const { secret } = await generateWebhookSecret(adminA, { kind: "BALLOADS" });
    expect((await balloads(a.slug, secret, { event: "nonsense" })).status).toBe(400);
    expect(await balloads(a.slug, ENV_BALLOADS, { event: "nonsense" })).toEqual(UNAUTHENTICATED);
    expect(await balloads(b.slug, secret, { event: "nonsense" })).toEqual(UNAUTHENTICATED);
    expect((await balloads(b.slug, ENV_BALLOADS, { event: "nonsense" })).status).toBe(400);
  });

  it("a receipt without a slug must be signed with the secret of the organisation that sent the message", async () => {
    const own = await acceptedWebhookSecrets(a.id, "BALLOADS");
    expect(own).toHaveLength(1);
    const { secret: secretB } = await generateWebhookSecret(adminB, { kind: "BALLOADS" });

    expect(await balloads(null, secretB, receipt)).toEqual(UNAUTHENTICATED);
    expect(await balloads(null, ENV_BALLOADS, receipt)).toEqual(UNAUTHENTICATED);
    const event = await a.db.engagementEvent.findFirstOrThrow({
      where: { meta: { path: ["messageId"], equals: MESSAGE_ID } },
    });
    expect(event.meta).toMatchObject({ status: "QUEUED" });

    const ok = await balloads(null, own[0], receipt);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ data: { type: "delivery", status: "SENT" } });
  });

  it("a receipt for a message nobody sent answers 401 like a bad signature", async () => {
    expect(await balloads(null, ENV_BALLOADS, { ...receipt, id: `${TAG}-nobody` })).toEqual(
      UNAUTHENTICATED,
    );
  });
});
