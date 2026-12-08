import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { LEAD_SOURCE_SEED } from "../../../../prisma/seed-lead-sources";
import { isReviewFirst, sourceTemplates } from "../service";
import { SOURCE_KEYS, SOURCES, sourceDefinition } from "./registry";

// E13-04: the registry holds every source of section 3 of the lead engine spec, one folder each,
// and is the single source of truth for channel, mode, plan and review-first. Rows are read from
// the spec itself, so the registry and the spec cannot drift apart.

/** Built sources whose public page calls ingestLead itself: E13-19 referral links. */
const PAGE_SOURCES = ["referral"];

type SpecRow = {
  key: string;
  channel: string | null;
  mode: string;
  ticket: string;
  reviewFirst: boolean;
  plan: "ALL" | "GROWTH";
};

function specRows(): SpecRow[] {
  const md = readFileSync(join(process.cwd(), "docs/01-product/05-lead-engine-spec.md"), "utf8");
  const section = md.slice(md.indexOf("## 3. Sources"), md.indexOf("## 4."));
  const rows: SpecRow[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    const key = cells[1]?.match(/^`([a-z-]+)`$/)?.[1];
    if (!key) continue;
    rows.push({
      key,
      channel: cells[2]!.startsWith("(") ? null : cells[2]!,
      mode: cells[3]!,
      ticket: cells[4]!,
      reviewFirst: cells[5] === "yes",
      plan: cells[6] === "all" ? "ALL" : "GROWTH",
    });
  }
  return rows;
}

const SPEC = specRows();
const DIR = join(process.cwd(), "src/modules/leadgen/sources");
/** Sources past E9-09 whose ticket has shipped them; each ticket adds its own key here. */
const BUILT_SOURCES: readonly string[] = [
  "facebook-messenger",
  "instagram-dm",
  "meta-lead-ads",
  "prospecting",
  "renewals",
  "telephony",
  "whatsapp",
  "x",
];

describe("source registry", () => {
  it("lists every source of the spec, in the spec's order, once", () => {
    expect(SPEC.length).toBe(35);
    expect(SOURCE_KEYS).toEqual(SPEC.map((r) => r.key));
    expect(new Set(SOURCE_KEYS).size).toBe(SOURCE_KEYS.length);
  });

  it.each(SPEC)("$key matches its row of the spec", (row) => {
    const def = sourceDefinition(row.key)!;
    expect(def).toBeDefined();
    expect({
      key: def.key,
      channel: def.channel,
      mode: def.mode,
      ticket: def.ticket,
      reviewFirst: def.reviewFirst,
      plan: def.plan,
    }).toEqual(row);
    expect(def.label.length).toBeGreaterThan(0);
  });

  it.each(SPEC)("$key has its own folder with an index and a fixtures folder", ({ key }) => {
    expect(existsSync(join(DIR, key, "index.ts"))).toBe(true);
    expect(statSync(join(DIR, key, "fixtures")).isDirectory()).toBe(true);
    const items = JSON.parse(readFileSync(join(DIR, key, "fixtures", "items.json"), "utf8"));
    expect(Array.isArray(items)).toBe(true);
    expect(sourceDefinition(key)!.fixtures.items).toEqual(items);
  });

  it("registers the E9-09 channels as built webhook sources with nothing to run", () => {
    for (const key of ["web-form", "email", "sms", "api"]) {
      const def = sourceDefinition(key)!;
      expect(def.built).toBe(true);
      expect(def.mode).toBe("webhook");
      expect(def.load).toBeUndefined();
    }
  });

  it("registers the AI prospector (E13-33) as a built poll source that loads its runner", () => {
    const def = sourceDefinition("prospecting")!;
    expect(def.built).toBe(true);
    expect(def.mode).toBe("poll");
    expect(typeof def.load).toBe("function");
  });

  it("loads the server code of each source its ticket has built", () => {
    for (const key of BUILT_SOURCES) {
      const def = sourceDefinition(key)!;
      expect(def.built, key).toBe(true);
      expect(def.load, key).toBeTypeOf("function");
    }
  });

  it("registers the sources fed by their own public page as built with nothing to run", () => {
    for (const key of PAGE_SOURCES) {
      const def = sourceDefinition(key)!;
      expect(def.built, key).toBe(true);
      expect(def.mode, key).toBe("webhook");
      expect(def.load, key).toBeUndefined();
    }
  });

  it("marks every other source not built, with nothing to load yet", () => {
    for (const def of SOURCES.filter(
      (s) =>
        s.ticket !== "E9-09" && !BUILT_SOURCES.includes(s.key) && !PAGE_SOURCES.includes(s.key),
    )) {
      expect(def.built, def.key).toBe(false);
      expect(def.load, def.key).toBeUndefined();
    }
  });

  it("builds the renewals source (E13-17) as an internal source with code to run", () => {
    const def = sourceDefinition("renewals")!;
    expect(def.built).toBe(true);
    expect(def.mode).toBe("internal");
    expect(def.load).toBeTypeOf("function");
  });

  it("gives poll and internal sources a default interval and webhook sources none", () => {
    for (const def of SOURCES) {
      if (def.mode === "webhook") expect(def.defaultIntervalMinutes, def.key).toBeNull();
      else expect(def.defaultIntervalMinutes, def.key).toBeGreaterThan(0);
    }
  });

  it("accepts each source's default settings with its own schema", () => {
    for (const def of SOURCES) {
      expect(def.configSchema.safeParse(def.defaultConfig).success, def.key).toBe(true);
    }
  });

  it("is where review-first is read from", () => {
    for (const row of SPEC) expect(isReviewFirst(row.key), row.key).toBe(row.reviewFirst);
  });

  it("knows nothing of an unknown or empty key", () => {
    expect(sourceDefinition("no-such-source")).toBeUndefined();
    expect(sourceDefinition(null)).toBeUndefined();
    expect(sourceDefinition("")).toBeUndefined();
  });

  it("matches the seed's starting rows (prisma/seed-lead-sources.ts)", () => {
    expect(LEAD_SOURCE_SEED).toEqual(
      sourceTemplates().map(({ key, enabled }) => ({ key, enabled })),
    );
  });
});
