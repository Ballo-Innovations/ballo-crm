import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { AppError } from "./errors";
import {
  ALWAYS_WRITABLE_MODELS,
  READ_ONLY_MESSAGE,
  SUSPENDED_MESSAGE,
  PAYMENT_GRACE_DAYS,
  WRITE_OPERATIONS,
  graceEndsAt,
  isGatedWrite,
  readOnlyReason,
  organisationAccess,
  webhookRefusal,
  writeRefusal,
} from "./organisation-access";
import { TRIAL_DAYS } from "./plans";

// E12-11: an organisation whose trial has ended is read-only until it is ACTIVE. E12-14: a
// suspended one cannot be used at all. The rule is one pure function; these are its edges.

const DAY_MS = 86_400_000;
const START = new Date("2026-11-01T08:00:00.000Z");
const ENDS = new Date(START.getTime() + TRIAL_DAYS * DAY_MS);
const trial = { status: "TRIALING", plan: "STARTER", trialEndsAt: ENDS } as const;

describe("organisationAccess", () => {
  it("is full up to the last second of day 14", () => {
    expect(organisationAccess(trial, START)).toBe("FULL");
    expect(organisationAccess(trial, new Date(ENDS.getTime() - 1000))).toBe("FULL");
    expect(organisationAccess(trial, new Date(ENDS.getTime() - 1))).toBe("FULL");
  });

  it("is read-only from the first second of day 15", () => {
    expect(organisationAccess(trial, ENDS)).toBe("READ_ONLY");
    expect(organisationAccess(trial, new Date(ENDS.getTime() + 1000))).toBe("READ_ONLY");
    expect(organisationAccess(trial, new Date(ENDS.getTime() + 400 * DAY_MS))).toBe("READ_ONLY");
  });

  it("applies to Growth as it does to Starter", () => {
    expect(organisationAccess({ ...trial, plan: "GROWTH" }, ENDS)).toBe("READ_ONLY");
  });

  it("leaves an ACTIVE organisation alone, whatever its old trial date", () => {
    const long = new Date(ENDS.getTime() + 400 * DAY_MS);
    expect(organisationAccess({ ...trial, status: "ACTIVE" }, long)).toBe("FULL");
    expect(organisationAccess({ ...trial, status: "ACTIVE", trialEndsAt: null }, long)).toBe(
      "FULL",
    );
  });

  it("leaves an ACTIVE organisation alone when it has never paid through BalloCRM", () => {
    const long = new Date(ENDS.getTime() + 400 * DAY_MS);
    expect(organisationAccess({ ...trial, status: "ACTIVE", paidUntil: null }, long)).toBe("FULL");
  });

  it("leaves an ENTERPRISE organisation alone", () => {
    const long = new Date(ENDS.getTime() + 400 * DAY_MS);
    expect(organisationAccess({ ...trial, plan: "ENTERPRISE" }, long)).toBe("FULL");
  });

  it("treats a trial with no end date as running", () => {
    expect(organisationAccess({ ...trial, trialEndsAt: null }, ENDS)).toBe("FULL");
  });

  it("is suspended when suspended, on every plan and before or after the trial", () => {
    for (const plan of ["STARTER", "GROWTH", "ENTERPRISE"] as const) {
      expect(organisationAccess({ status: "SUSPENDED", plan, trialEndsAt: ENDS }, START)).toBe(
        "SUSPENDED",
      );
      expect(organisationAccess({ status: "SUSPENDED", plan, trialEndsAt: null }, ENDS)).toBe(
        "SUSPENDED",
      );
    }
  });
});

// E12-10: an ACTIVE organisation's paid month, then PAYMENT_GRACE_DAYS, then read-only.
describe("organisationAccess after a paid month", () => {
  const paidUntil = new Date("2026-12-15T10:00:00.000Z");
  const paid = { status: "ACTIVE", plan: "GROWTH", trialEndsAt: ENDS, paidUntil } as const;
  const graceEnd = graceEndsAt(paidUntil);

  it("has a grace period of a few days", () => {
    expect(PAYMENT_GRACE_DAYS).toBe(3);
    expect(graceEnd.getTime() - paidUntil.getTime()).toBe(PAYMENT_GRACE_DAYS * DAY_MS);
  });

  it("is full while the month runs and through the last second of the grace period", () => {
    expect(organisationAccess(paid, new Date(paidUntil.getTime() - DAY_MS))).toBe("FULL");
    expect(organisationAccess(paid, paidUntil)).toBe("FULL");
    expect(organisationAccess(paid, new Date(graceEnd.getTime() - 1))).toBe("FULL");
  });

  it("is read-only from the first moment after the grace period", () => {
    expect(organisationAccess(paid, graceEnd)).toBe("READ_ONLY");
    expect(organisationAccess(paid, new Date(graceEnd.getTime() + 90 * DAY_MS))).toBe("READ_ONLY");
  });

  it("does not apply to Enterprise or to a suspended organisation", () => {
    const late = new Date(graceEnd.getTime() + DAY_MS);
    expect(organisationAccess({ ...paid, plan: "ENTERPRISE" }, late)).toBe("FULL");
    expect(organisationAccess({ ...paid, status: "SUSPENDED" }, late)).toBe("SUSPENDED");
  });

  it("says why for the banner: a lapsed payment, or the end of the trial", () => {
    expect(readOnlyReason(paid)).toBe("PAYMENT_OVERDUE");
    expect(readOnlyReason(trial)).toBe("TRIAL_ENDED");
    expect(readOnlyReason({ ...trial, paidUntil: null })).toBe("TRIAL_ENDED");
  });
});

describe("writeRefusal", () => {
  it("is nothing for full access", () => {
    expect(writeRefusal("FULL")).toBeNull();
  });

  it("is FORBIDDEN with the way to continue for a read-only organisation", () => {
    const refusal = writeRefusal("READ_ONLY");
    expect(refusal).toBeInstanceOf(AppError);
    expect(refusal?.code).toBe("FORBIDDEN");
    expect(refusal?.message).toBe(READ_ONLY_MESSAGE);
    expect(READ_ONLY_MESSAGE).toMatch(/trial has ended/);
    // E12-10: the way to continue is to pay, in Settings, Billing (it was /enquiry before).
    expect(READ_ONLY_MESSAGE).toMatch(/\/settings\?tab=billing/);
  });

  it("is FORBIDDEN for a suspended organisation", () => {
    expect(writeRefusal("SUSPENDED")?.code).toBe("FORBIDDEN");
    expect(writeRefusal("SUSPENDED")?.message).toBe(SUSPENDED_MESSAGE);
  });
});

describe("webhookRefusal", () => {
  it("lets a webhook through for full access", () => {
    expect(webhookRefusal("FULL")).toBeNull();
  });

  it("answers a suspended organisation exactly like a bad signature", () => {
    expect(webhookRefusal("SUSPENDED")).toEqual({
      status: 401,
      body: { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
    });
  });

  it("tells a read-only organisation's sender why, with 403", () => {
    expect(webhookRefusal("READ_ONLY")).toEqual({
      status: 403,
      body: { error: { code: "FORBIDDEN", message: READ_ONLY_MESSAGE } },
    });
  });
});

describe("isGatedWrite", () => {
  const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
  // Every write Prisma offers on a model. If a Prisma upgrade adds one, this list and
  // WRITE_OPERATIONS must both learn it.
  const writes = [
    "create",
    "createMany",
    "createManyAndReturn",
    "update",
    "updateMany",
    "updateManyAndReturn",
    "upsert",
    "delete",
    "deleteMany",
  ];
  const reads = [
    "findUnique",
    "findUniqueOrThrow",
    "findFirst",
    "findFirstOrThrow",
    "findMany",
    "count",
    "aggregate",
    "groupBy",
  ];

  it("knows every write operation", () => {
    expect([...WRITE_OPERATIONS].sort()).toEqual([...writes].sort());
  });

  it("lets only the platform's own bookkeeping through", () => {
    expect([...ALWAYS_WRITABLE_MODELS].sort()).toEqual([
      "AiArtifact",
      "AuditLog",
      "IntegrationLog",
      "Payment",
    ]);
  });

  it("gates every write on every other model, so a new table is covered without a change", () => {
    for (const model of models) {
      for (const operation of writes) {
        expect(isGatedWrite(model, operation), `${model}.${operation}`).toBe(
          !ALWAYS_WRITABLE_MODELS.has(model),
        );
      }
    }
  });

  it("never gates a read", () => {
    for (const model of models) {
      for (const operation of reads) {
        expect(isGatedWrite(model, operation), `${model}.${operation}`).toBe(false);
      }
    }
  });
});

// The tenant client refuses writes for a read-only organisation, so a write is only outside the
// rule if it uses the platform client. These are the only files that may import it; each one's
// writes are either inside `withAudit` (which asks the same rule first) or are not a change to
// an organisation's records (ADR-005, "Read-only and suspended organisations"). Adding a file
// here needs that argument, and a test in src/lib/organisation-access.int.test.ts.
describe("the platform client", () => {
  const src = fileURLToPath(new URL("..", import.meta.url));
  const ALLOWED = [
    "app/enquiry/page.tsx",
    "auth.ts",
    "lib/api-auth.ts",
    "lib/llm.ts",
    "lib/organisation.ts",
    "lib/tenant-db.ts",
    // E12-10: the organisation's own row (plan, status, paid until) and its active-member count,
    // read for the Billing tab and changed when a payment is confirmed or a plan is switched.
    // Payments themselves go through tenantDb; the writes are inside withAudit.
    "modules/billing/mutations.ts",
    "modules/billing/queries.ts",
    // The comms tick's advisory lock, one per server; it lists organisations, then works through
    // each one's tenant client.
    "modules/campaigns/scheduler.ts",
    "modules/cims/mutations.ts",
    "modules/cims/queries.ts",
    "modules/contracts/mutations.ts",
    "modules/contracts/queries.ts",
    // E14-09: the organisation's response time (inboxResponseMinutes) is on its own row.
    "modules/inbox/mutations.ts",
    "modules/inbox/queries.ts",
    "modules/integrations/webhook-store.ts",
    // The scheduler's advisory lock is one per server, not per organisation.
    "modules/intelligence/scheduler.ts",
    // E13-05: connected channel accounts. The account id is unique across the platform, so a
    // connect checks no other organisation holds it; releasing (disconnect, suspension) deletes
    // the token and stops the sources with an explicit organisation filter, which must work for
    // an organisation that may no longer write (taking access away is always allowed); the
    // token check walks every organisation's expiring tokens like the tick does.
    "modules/leadgen/channels/store.ts",
    // The lead source tick's advisory lock, likewise one per server (E13-04).
    "modules/leadgen/scheduler.ts",
    // E13-05: a platform app's webhook names an account, not an organisation: the account is
    // looked up across the platform (like a slug in lib/organisation.ts), then everything goes
    // through that organisation's tenant client.
    "modules/leadgen/webhooks/handler.ts",
    // E17-05: whether synced mail keeps its whole text (syncFullBody) is on the organisation's
    // row; mailboxes and synced items go through tenantDb.
    "modules/mailsync/mutations.ts",
    "modules/mailsync/queries.ts",
    // E15-09: a public material link (/m/<code>) names its organisation by its code.
    "modules/materials/queries.ts",
    // The setup chat keeps its conversation on the organisation (onboardingDraft).
    "modules/onboarding/chat-mutations.ts",
    "modules/onboarding/mutations.ts",
    "modules/organisations/mutations.ts",
    "modules/organisations/queries.ts",
    // Password reset works on a person and their reset tokens, which belong to no organisation.
    "modules/password-reset/mutations.ts",
    // E21-15: a mobile money request carries the organisation's own name and slug, and the
    // organisation table is read through the platform client.
    "modules/payments/mutations.ts",
    "modules/pipeline/intake/handler.ts",
    // E12-14, the platform console: the one place that reads across organisations.
    "modules/platform/mutations.ts",
    "modules/platform/queries.ts",
    // E21-17: a customer portal link (/portal/<token>) names its organisation by its token.
    "modules/portal/mutations.ts",
    // E15-04: a public quote link (/quote/<token>) names its organisation by its token.
    "modules/quotes/mutations.ts",
    // E17-06: the website script names its organisation by its site key, and the tracking
    // settings are on the organisation's row; visitors and visits go through tenantDb.
    "modules/sitevisits/mutations.ts",
    "modules/sitevisits/queries.ts",
    // WhatsApp Embedded Signup: a business account belongs to one organisation only, so who
    // owns it is a platform lookup; the organisation's name labels a mock-mode number.
    "modules/whatsapp/store.ts",
  ];

  function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return files(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });
  }
  const sources = files(src).map((path) => ({
    path: relative(src, path),
    text: readFileSync(path, "utf8"),
  }));

  it("is imported only by the files that have a reason to", () => {
    const importers = sources
      .filter(({ text }) => /from "(@\/lib\/db|\.\/db)"/.test(text))
      .map(({ path }) => path)
      .filter((path) => !path.startsWith("test/"))
      .sort();
    expect(importers).toEqual(ALLOWED);
  });

  it("is the only way past the check in withAudit, and only the platform console takes it", () => {
    const users = sources
      .filter(({ path, text }) => path !== "lib/audit.ts" && /asPlatform: true/.test(text))
      .map(({ path }) => path);
    expect(users).toEqual(["modules/platform/mutations.ts"]);
  });

  it("lets a read-only organisation pay, and only billing takes that way (E12-10)", () => {
    const users = sources
      .filter(({ path, text }) => path !== "lib/audit.ts" && /asBilling: true/.test(text))
      .map(({ path }) => path);
    expect(users).toEqual(["modules/billing/mutations.ts"]);
  });
});
