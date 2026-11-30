import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// E10-08: the seed spec and the sample data name no real organisation (fictional, plausible
// names in the same sector instead). Infratel, the client, is the one real name allowed.
const REAL =
  /Ministry of Health|\bZRA\b|Lusaka City Council|UN Lusaka|\bZESCO\b|\bUNZA\b|Levy Mwanawasa|Shoprite|Cavendish|Hope Zambia|Water4All/i;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

describe("demo data names", () => {
  it("the seed spec uses only fictional organisation names", () => {
    expect(read("docs/05-qa/03-demo-data-seed-spec.md")).not.toMatch(REAL);
  });

  it("the sample accounts use only fictional organisation names", () => {
    const names = (JSON.parse(read("prisma/seed/accounts-sample.json")) as { name: string }[]).map(
      (a) => a.name,
    );
    expect(names.join("; ")).not.toMatch(REAL);
    expect(names).toContain("Mwembeshi Health Directorate");
  });
});
