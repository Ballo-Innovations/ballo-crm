#!/usr/bin/env node
// Copies every lead source's fixtures (src/modules/leadgen/sources/<key>/fixtures/*.json) into
// mock-integrations/feeds/<key>.json, which mock-integrations serves at GET /leadgen/feeds/<key>
// (E13-05). The mock is built on its own (its Docker context is mock-integrations/), so it keeps a
// copy; src/modules/leadgen/webhooks/feeds.test.ts fails when the copy is out of date.
//
//   node scripts/sync-lead-feeds.mjs           write the feeds
//   node scripts/sync-lead-feeds.mjs --check   exit 1 when a feed differs
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const sources = join(root, "src/modules/leadgen/sources");
const out = join(root, "mock-integrations/feeds");
const check = process.argv.includes("--check");

/** The feed file for one source, as mock-integrations serves it. */
export function feedOf(key) {
  const dir = join(sources, key, "fixtures");
  const fixtures = {};
  for (const f of readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()) {
    fixtures[f.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(dir, f), "utf8"));
  }
  return `${JSON.stringify({ source: key, fixtures }, null, 2)}\n`;
}

const keys = readdirSync(sources, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(sources, d.name, "fixtures")))
  .map((d) => d.name)
  .sort();

let stale = 0;
if (!check) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
}
for (const key of keys) {
  const file = join(out, `${key}.json`);
  const want = feedOf(key);
  if (check) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== want) {
      process.stderr.write(`stale feed: ${key}\n`);
      stale += 1;
    }
  } else {
    writeFileSync(file, want);
  }
}
if (check && stale) process.exit(1);
process.stdout.write(`${check ? "checked" : "wrote"} ${keys.length} lead source feeds\n`);
