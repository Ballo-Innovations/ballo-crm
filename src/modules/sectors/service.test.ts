import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  keyFromName,
  offeredSectors,
  planSectorSave,
  rowsFromProposal,
  sectorFilterOptions,
  sectorKeyFromSlug,
  sectorName,
  sectorNames,
  sectorSlug,
  usageText,
} from "./service";
import {
  DEFAULT_SECTORS,
  proposedSectorsSchema,
  sectorListSchema,
  type SectorSetting,
} from "./types";

const setting = (key: string, name: string, accounts = 0, leads = 0): SectorSetting => ({
  key,
  name,
  archived: false,
  accounts,
  leads,
});

describe("DEFAULT_SECTORS: the list every organisation starts with", () => {
  it("is the old fixed list, in order, with the names the screens showed", () => {
    expect(DEFAULT_SECTORS.map((s) => [s.key, s.name])).toEqual([
      ["BANKING", "Banking"],
      ["MINING", "Mining"],
      ["TELECOMS", "Telecoms"],
      ["GOVERNMENT", "Government"],
      ["NGO", "NGO"],
      ["RETAIL", "Retail"],
      ["ENERGY", "Energy"],
      ["EDUCATION_HEALTH", "Education & health"],
    ]);
  });

  it("matches the rows the migration writes for every organisation", () => {
    const sql = readFileSync(
      fileURLToPath(
        new URL(
          "../../../prisma/migrations/20261203140000_sector_options/migration.sql",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const rows = [...sql.matchAll(/\('([A-Z_]+)', '([^']+)', (\d+)\)/g)].map((m) => [
      m[1],
      m[2],
      Number(m[3]),
    ]);
    expect(rows).toEqual(DEFAULT_SECTORS.map((s, i) => [s.key, s.name, i + 1]));
  });
});

describe("sector links use the key, not a database id", () => {
  it("turns a key into a slug and back", () => {
    expect(sectorSlug("EDUCATION_HEALTH")).toBe("education-health");
    expect(sectorKeyFromSlug("education-health")).toBe("EDUCATION_HEALTH");
    expect(sectorKeyFromSlug("AGRICULTURE_2")).toBe("AGRICULTURE_2");
  });

  it("refuses a slug that cannot be a key", () => {
    expect(sectorKeyFromSlug("")).toBeNull();
    expect(sectorKeyFromSlug("ba nking")).toBeNull();
    expect(sectorKeyFromSlug("2-banks")).toBeNull();
    expect(sectorKeyFromSlug("%E2%80%94")).toBeNull();
    expect(sectorKeyFromSlug("%E0%A4%A")).toBeNull();
  });
});

describe("keyFromName: a key for a new sector", () => {
  it("is the name in upper case with underscores", () => {
    expect(keyFromName("Agriculture & food", new Set())).toBe("AGRICULTURE_FOOD");
    expect(keyFromName("  Café owners ", new Set())).toBe("CAFE_OWNERS");
  });

  it("never reuses a key the organisation has", () => {
    expect(keyFromName("Banking", new Set(["BANKING"]))).toBe("BANKING_2");
    expect(keyFromName("Banking", new Set(["BANKING", "BANKING_2"]))).toBe("BANKING_3");
  });

  it("always gives a valid key, even from digits or symbols", () => {
    expect(keyFromName("3D printing", new Set())).toBe("S_3D_PRINTING");
    expect(keyFromName("&&&", new Set())).toBe("SECTOR");
    expect(keyFromName("x".repeat(80), new Set()).length).toBeLessThanOrEqual(40);
  });
});

describe("names", () => {
  const names = sectorNames([{ key: "BANKING", name: "Financial services", archived: false }]);

  it("shows the organisation's own name for a key", () => {
    expect(sectorName(names, "BANKING")).toBe("Financial services");
  });

  it("shows an unknown key in words, and nothing for no sector", () => {
    expect(sectorName(names, "EDUCATION_HEALTH")).toBe("Education health");
    expect(sectorName(names, null)).toBe("");
  });
});

describe("offeredSectors: what a picker lists", () => {
  const options = [
    { key: "A", name: "A", archived: false },
    { key: "B", name: "B", archived: true },
  ];

  it("leaves out archived sectors", () => {
    expect(offeredSectors(options).map((o) => o.key)).toEqual(["A"]);
  });

  it("keeps a record's own archived sector so editing it does not change it", () => {
    expect(offeredSectors(options, "B").map((o) => o.key)).toEqual(["A", "B"]);
  });
});

describe("sectorFilterOptions: a list filter", () => {
  it("lists every sector, marking archived ones", () => {
    expect(
      sectorFilterOptions([
        { key: "A", name: "Agriculture", archived: false },
        { key: "B", name: "Banking", archived: true },
      ]),
    ).toEqual([
      { value: "A", label: "Agriculture" },
      { value: "B", label: "Banking (archived)" },
    ]);
  });
});

describe("sectorListSchema: the list an admin saves", () => {
  it("accepts renames, new rows and archived rows", () => {
    expect(
      sectorListSchema.safeParse([
        { key: "BANKING", name: "Finance", archived: false },
        { key: null, name: "Agriculture", archived: false },
        { key: "NGO", name: "NGO", archived: true },
      ]).success,
    ).toBe(true);
  });

  it("refuses duplicate names, ignoring case, on the second one", () => {
    const res = sectorListSchema.safeParse([
      { key: "BANKING", name: "Banking" },
      { key: null, name: "banking" },
    ]);
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual([1, "name"]);
  });

  it("refuses an empty name, a list with nothing in use, and a bad key", () => {
    expect(sectorListSchema.safeParse([{ key: null, name: " " }]).success).toBe(false);
    expect(sectorListSchema.safeParse([{ key: "A", name: "A", archived: true }]).success).toBe(
      false,
    );
    expect(sectorListSchema.safeParse([{ key: "bad key", name: "A" }]).success).toBe(false);
  });
});

describe("planSectorSave", () => {
  const current = [setting("BANKING", "Banking", 3, 1), setting("NGO", "NGO"), setting("X", "X")];

  it("renames and reorders without touching keys, and gives new rows a fresh key", () => {
    const res = planSectorSave(current, [
      { key: "NGO", name: "Non-profits", archived: false },
      { key: "BANKING", name: "Finance", archived: false },
      { key: "X", name: "X", archived: true },
      { key: null, name: "Banking", archived: false },
    ]);
    expect(res).toEqual({
      ok: true,
      plan: {
        keep: [
          { key: "NGO", name: "Non-profits", order: 1, archived: false, isNew: false },
          { key: "BANKING", name: "Finance", order: 2, archived: false, isNew: false },
          { key: "X", name: "X", order: 3, archived: true, isNew: false },
          { key: "BANKING_2", name: "Banking", order: 4, archived: false, isNew: true },
        ],
        remove: [],
      },
    });
  });

  it("deletes a sector nothing uses when it is left out", () => {
    const res = planSectorSave(current, [
      { key: "BANKING", name: "Banking", archived: false },
      { key: "NGO", name: "NGO", archived: false },
    ]);
    expect(res.ok && res.plan.remove).toEqual(["X"]);
  });

  it("refuses to delete a sector in use, and says what uses it", () => {
    const res = planSectorSave(current, [{ key: "NGO", name: "NGO", archived: false }]);
    expect(res).toMatchObject({
      ok: false,
      message:
        "Banking is used by 3 accounts and 1 lead, so it cannot be deleted. Rename or archive it instead.",
    });
  });

  it("refuses a key the organisation does not have (another organisation's sector)", () => {
    const res = planSectorSave(current, [
      ...current.map((s) => ({ key: s.key, name: s.name, archived: false })),
      { key: "THEIRS", name: "Theirs", archived: false },
    ]);
    expect(res).toMatchObject({ ok: false, fields: { "3.name": expect.any(String) } });
  });
});

describe("usageText", () => {
  it("counts accounts and leads", () => {
    expect(usageText({ accounts: 1, leads: 0 })).toBe("1 account");
    expect(usageText({ accounts: 0, leads: 2 })).toBe("2 leads");
    expect(usageText({ accounts: 0, leads: 0 })).toBe("");
  });
});

describe("rowsFromProposal: taking onboarding's proposed sectors", () => {
  it("keeps matching sectors by name, adds the new, drops unused ones", () => {
    const current = DEFAULT_SECTORS.map((s) => setting(s.key, s.name));
    expect(rowsFromProposal(current, ["Retail", "Hospitality", "banking"])).toEqual([
      { key: "RETAIL", name: "Retail", archived: false },
      { key: null, name: "Hospitality", archived: false },
      { key: "BANKING", name: "banking", archived: false },
    ]);
  });

  it("archives, never deletes, a sector already in use that the proposal leaves out", () => {
    const current = [setting("MINING", "Mining", 2), setting("NGO", "NGO")];
    expect(rowsFromProposal(current, ["Hospitality"])).toEqual([
      { key: null, name: "Hospitality", archived: false },
      { key: "MINING", name: "Mining", archived: true },
    ]);
  });

  it("proposals are checked like an admin's own list", () => {
    expect(proposedSectorsSchema.safeParse(["A", "a"]).success).toBe(false);
    expect(proposedSectorsSchema.safeParse([]).success).toBe(false);
    expect(proposedSectorsSchema.safeParse(["Agriculture"]).success).toBe(true);
  });
});

// E12-20: a recommendation rule names sectors by key. Deleting a sector a rule names would
// silently widen or break the rule, so it is refused like one in use; archiving keeps it working.
describe("a sector a recommendation rule names", () => {
  const ruled: SectorSetting = { ...setting("MINING", "Mining"), rules: 2 };

  it("counts in what uses it", () => {
    expect(usageText({ accounts: 0, leads: 0, rules: 1 })).toBe("1 recommendation rule");
    expect(usageText({ accounts: 3, leads: 0, rules: 2 })).toBe(
      "3 accounts and 2 recommendation rules",
    );
    expect(usageText({ accounts: 1, leads: 1, rules: 1 })).toBe(
      "1 account, 1 lead and 1 recommendation rule",
    );
  });

  it("cannot be deleted, only renamed or archived", () => {
    const res = planSectorSave(
      [ruled, setting("NGO", "NGO")],
      [{ key: "NGO", name: "NGO", archived: false }],
    );
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/recommendation rule/) });
    const archived = planSectorSave(
      [ruled, setting("NGO", "NGO")],
      [
        { key: "NGO", name: "NGO", archived: false },
        { key: "MINING", name: "Mining", archived: true },
      ],
    );
    expect(archived.ok).toBe(true);
  });

  it("is archived, not deleted, when onboarding's proposal leaves it out", () => {
    expect(rowsFromProposal([ruled], ["Hospitality"])).toEqual([
      { key: null, name: "Hospitality", archived: false },
      { key: "MINING", name: "Mining", archived: true },
    ]);
  });
});
