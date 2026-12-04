import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// E12-16: organisation data is formatted in the organisation's own currency, through
// `formatMoney` or `formatFor`. Kwacha-only `formatZMW` / `formatZMWCompact` are left for
// BalloCRM's own prices, which are always in kwacha. This pins who may still use them.
const KWACHA_ONLY: Record<string, string> = {
  "lib/money.ts": "where they are defined",
  "lib/money.test.ts": "their own tests",
  "lib/plans.ts": "plan prices are kwacha (E12-10)",
  "lib/plans.test.ts": "plan prices are kwacha (E12-10)",
  "app/(app)/settings/billing-tab.tsx": "what BalloCRM charges, in kwacha (E12-10)",
  "components/marketing/product-showcase.tsx": "the marketing site's sample figures",
  "modules/agent/agent.int.test.ts": "expected text for a kwacha test organisation",
  "modules/assistant/assistant.int.test.ts": "expected text for a kwacha test organisation",
  "modules/templates/service.test.ts": "expected text for a kwacha organisation (the default)",
};

const src = fileURLToPath(new URL("..", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("formatZMW callers", () => {
  it("only BalloCRM's own prices use the kwacha-only formatters", () => {
    const users = files(src)
      .filter((path) => /\bformatZMW(Compact)?\b/.test(readFileSync(path, "utf8")))
      .map((path) => relative(src, path).split("\\").join("/"))
      .filter((path) => path !== "lib/money-callers.test.ts");
    expect(users.filter((path) => !(path in KWACHA_ONLY))).toEqual([]);
  });
});
