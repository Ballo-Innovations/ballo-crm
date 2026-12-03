import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { AI_CALL_KIND } from "./extraction-client";
import {
  classifyReply,
  createFakeBrutus,
  errorReply,
  extractReply,
  malformedReply,
  TIMEOUT,
} from "./fake-brutus";
import { AI_CALLS_PER_DAY, classifyText, extractStructured, startOfUtcDay } from "./llm";

// E13-06: extractStructured and classifyText against a real database. Brutus is the fake from
// src/lib/fake-brutus.ts; no test calls the real one. The cache is AiArtifact, per organisation;
// the daily allowance counts AI_CALL rows since midnight UTC.

const TAG = `lx${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const schema = z.object({
  company: z.string().optional(),
  town: z.string().optional(),
  budget: z.number().optional(),
});
const SOURCE = `${TAG} Mansa Water Trust is based in Mansa.\nEstimated budget: K1,200,000.`;
const request = { kind: "int-test", schema, source: SOURCE, refId: `${TAG}:lead` };
const good = extractReply({
  company: { value: `${TAG} Mansa Water Trust`, quote: `${TAG} Mansa Water Trust is based` },
  town: { value: "Mansa", quote: "is based in Mansa." },
  budget: { value: 1200000, quote: "Estimated budget: K1,200,000." },
});

let a: TestOrg;
let b: TestOrg;
let starter: TestOrg;

const extractRows = (org: TestOrg) =>
  org.db.aiArtifact.findMany({ where: { kind: "EXTRACT:int-test" } });
const callRows = (org: TestOrg) => org.db.aiArtifact.count({ where: { kind: AI_CALL_KIND } });

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  starter = await createTestOrg(`${TAG}s`);
  await db.organisation.update({ where: { id: starter.id }, data: { plan: "STARTER" } });
});

afterAll(async () => {
  await a?.remove();
  await b?.remove();
  await starter?.remove();
});

describe("extractStructured with the AiArtifact cache", () => {
  it("stores the accepted result with the organisation and a hash, not the text", async () => {
    const fake = createFakeBrutus(good);
    const out = await extractStructured(a.id, request, fake.deps);
    expect(out?.values).toEqual({
      company: `${TAG} Mansa Water Trust`,
      town: "Mansa",
      budget: 1200000,
    });
    expect(out?.fields.town).toEqual({ value: "Mansa", quote: "is based in Mansa." });
    const rows = await extractRows(a);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organisationId: a.id,
      refId: request.refId,
      model: "recorded",
    });
    expect(rows[0]!.prompt).toMatch(/^sha256:/);
    expect(rows[0]!.prompt).not.toContain("Mansa");
    expect(await callRows(a)).toBe(1);
  });

  it("cache hit: a repeat makes no call", async () => {
    const fake = createFakeBrutus(good);
    const out = await extractStructured(a.id, request, fake.deps);
    expect(out?.values.town).toBe("Mansa");
    expect(fake.calls).toHaveLength(0);
    expect(await callRows(a)).toBe(1);
  });

  it("changed input is a miss: a new call and a new row", async () => {
    const fake = createFakeBrutus(good);
    await extractStructured(
      a.id,
      { ...request, source: `${SOURCE}\nClosing: 15 December 2026.` },
      fake.deps,
    );
    expect(fake.calls).toHaveLength(1);
    expect(await extractRows(a)).toHaveLength(2);
  });

  it("another organisation is never answered from the first one's cache", async () => {
    const fake = createFakeBrutus(good);
    const out = await extractStructured(b.id, request, fake.deps);
    expect(fake.calls).toHaveLength(1);
    expect(out?.values.town).toBe("Mansa");
    expect((await extractRows(b)).map((r) => r.organisationId)).toEqual([b.id]);
    // And b's tenant client cannot read a's rows: asking for a's organisation is overridden by
    // b's own (src/lib/tenant-scope.ts), so everything it returns is b's.
    const seen = await b.db.aiArtifact.findMany({
      where: { organisationId: a.id },
      select: { organisationId: true },
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r.organisationId === b.id)).toBe(true);
  });

  it("an invented value is dropped and only the checked result is stored", async () => {
    const fake = createFakeBrutus(
      extractReply({
        town: { value: "Lusaka", quote: "is based in Mansa." },
        budget: { value: 1200000, quote: "Estimated budget: K1,200,000." },
      }),
    );
    const out = await extractStructured(
      a.id,
      { ...request, refId: `${TAG}:invented`, source: `${SOURCE}\ninvented` },
      fake.deps,
    );
    expect(out?.values).toEqual({ budget: 1200000 });
    expect(out?.dropped).toEqual([{ field: "town", reason: "value not in the source" }]);
  });
});

describe("failures return null and cache nothing", () => {
  const fresh = (name: string) => ({
    ...request,
    refId: `${TAG}:${name}`,
    source: `${SOURCE}\n${name}`,
  });
  const rowsFor = (refId: string) =>
    a.db.aiArtifact.count({ where: { refId, kind: "EXTRACT:int-test" } });

  it("key unset", async () => {
    const fake = createFakeBrutus(good);
    const req = fresh("unset");
    const out = await extractStructured(a.id, req, {
      ...fake.deps,
      env: { url: "https://brutus.test", apiKey: undefined },
    });
    expect(out).toBeNull();
    expect(fake.calls).toHaveLength(0);
    expect(await rowsFor(req.refId)).toBe(0);
  });

  it.each([
    ["HTTP error", errorReply(500)],
    ["timeout", TIMEOUT],
    ["malformed reply", malformedReply()],
  ] as const)("%s", async (name, reply) => {
    const fake = createFakeBrutus(reply);
    const req = fresh(name);
    expect(await extractStructured(a.id, req, { ...fake.deps, timeoutMs: 30 })).toBeNull();
    expect(fake.calls).toHaveLength(1);
    expect(await rowsFor(req.refId)).toBe(0);
  });
});

describe("plan and daily allowance", () => {
  it("a plan without AI runs no call: null, so the caller's rules decide", async () => {
    const fake = createFakeBrutus(good);
    expect(await extractStructured(starter.id, request, fake.deps)).toBeNull();
    expect(
      await classifyText(
        starter.id,
        { kind: "int-test", labels: ["SALES"], text: "we need fibre", refId: "x" },
        fake.deps,
      ),
    ).toBeNull();
    expect(fake.calls).toHaveLength(0);
    expect(await callRows(starter)).toBe(0);
  });

  it("an unknown organisation gives null", async () => {
    const fake = createFakeBrutus(good);
    expect(await extractStructured("no-such-org", request, fake.deps)).toBeNull();
    expect(fake.calls).toHaveLength(0);
  });

  it("calls stop at the plan's daily allowance and start again the next UTC day", async () => {
    // Growth: 500 a day. Fill b's day up to one short of it.
    await db.organisation.update({ where: { id: b.id }, data: { plan: "GROWTH" } });
    const now = new Date();
    const today = startOfUtcDay(now);
    const used = await b.db.aiArtifact.count({
      where: { kind: AI_CALL_KIND, createdAt: { gte: today } },
    });
    await db.aiArtifact.createMany({
      data: Array.from({ length: AI_CALLS_PER_DAY.GROWTH - 1 - used }, (_, i) => ({
        organisationId: b.id,
        kind: AI_CALL_KIND,
        refId: `filler-${i}`,
        prompt: "",
        output: "",
        model: "brutus",
        createdAt: today,
      })),
    });
    const fake = createFakeBrutus(good);
    const opts = { now: () => now };
    const one = await extractStructured(
      b.id,
      { ...request, source: `${SOURCE}\nday one` },
      fake.deps,
      opts,
    );
    expect(one).not.toBeNull();
    const two = await extractStructured(
      b.id,
      { ...request, source: `${SOURCE}\nday two` },
      fake.deps,
      opts,
    );
    expect(two).toBeNull();
    expect(fake.calls).toHaveLength(1);
    expect(await callRows(b)).toBeGreaterThanOrEqual(AI_CALLS_PER_DAY.GROWTH);

    // The next UTC day the count starts again.
    const tomorrow = { now: () => new Date(today.getTime() + 24 * 3600 * 1000 + 5 * 60 * 1000) };
    const three = await extractStructured(
      b.id,
      { ...request, source: `${SOURCE}\nday two` },
      fake.deps,
      tomorrow,
    );
    expect(three).not.toBeNull();
    expect(fake.calls).toHaveLength(2);
  });

  it("the allowance table follows the spec (section 8)", () => {
    expect(AI_CALLS_PER_DAY).toEqual({ STARTER: 0, GROWTH: 500, ENTERPRISE: 3000 });
    expect(startOfUtcDay(new Date("2026-12-03T23:59:59.000Z")).toISOString()).toBe(
      "2026-12-03T00:00:00.000Z",
    );
  });
});

describe("classifyText", () => {
  it("returns the label and the quote, caches per organisation and repeats with no call", async () => {
    const fake = createFakeBrutus(classifyReply("SALES", "we need a quotation"));
    const req = {
      kind: "int-triage",
      labels: ["SALES", "SUPPORT"] as const,
      text: `${TAG}: we need a quotation for fibre`,
      refId: `${TAG}:msg`,
    };
    expect(await classifyText(a.id, req, fake.deps)).toEqual({
      label: "SALES",
      quote: "we need a quotation",
    });
    expect(await classifyText(a.id, req, fake.deps)).toEqual({
      label: "SALES",
      quote: "we need a quotation",
    });
    expect(fake.calls).toHaveLength(1);
    expect(await a.db.aiArtifact.count({ where: { kind: "CLASSIFY:int-triage" } })).toBe(1);
  });
});
