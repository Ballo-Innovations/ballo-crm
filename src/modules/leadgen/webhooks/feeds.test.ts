import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { SOURCE_KEYS } from "../sources/registry";

// E13-05: mock-integrations serves each source's fixtures as its feed. The mock is built on its
// own, so it keeps a copy (mock-integrations/feeds); this fails when a source's fixtures change
// without `pnpm leads:feeds` (scripts/sync-lead-feeds.mjs).

const root = process.cwd();
const sources = join(root, "src/modules/leadgen/sources");
const feeds = join(root, "mock-integrations/feeds");

function expected(key: string): string {
  const dir = join(sources, key, "fixtures");
  const fixtures: Record<string, unknown> = {};
  for (const f of readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()) {
    fixtures[f.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(dir, f), "utf8"));
  }
  return `${JSON.stringify({ source: key, fixtures }, null, 2)}\n`;
}

describe("mock-integrations lead feeds", () => {
  it("has an up-to-date feed for every source in the registry", () => {
    const stale = SOURCE_KEYS.filter((key) => {
      const file = join(feeds, `${key}.json`);
      return !existsSync(file) || readFileSync(file, "utf8") !== expected(key);
    });
    expect(stale, "run `pnpm leads:feeds`").toEqual([]);
  });
});
