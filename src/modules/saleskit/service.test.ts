import { describe, expect, it } from "vitest";

import type { HeadToHead } from "@/modules/competitors/service";

import {
  battlecardText,
  battlecardWritten,
  bulletLines,
  coverageByProduct,
  coverageBySector,
  dealTabFrom,
  gapSource,
  guideText,
  kitMaterials,
  kitOpenParam,
  kitRecord,
  kitSectionFrom,
  legacyKitHref,
  openDealCounts,
  parseKitOpen,
} from "./service";

// The sales kit, page review of 16 Dec 2026 (option C, "Kit in the deal"): the deal modal's
// Sales kit tab, the Kit library under Pipeline with its coverage grid, and the old pages
// folding into it.

describe("the deal modal's tabs in the URL", () => {
  it("opens the Sales kit tab from ?tab=kit and the score from ?tab=score", () => {
    expect(dealTabFrom("kit")).toBe("kit");
    expect(dealTabFrom("score")).toBe("score");
    expect(dealTabFrom(["kit", "score"])).toBe("kit");
  });

  it("falls back to Overview for anything else", () => {
    expect(dealTabFrom(undefined)).toBe("overview");
    expect(dealTabFrom("")).toBe("overview");
    expect(dealTabFrom("KIT")).toBe("overview");
    expect(dealTabFrom("files")).toBe("overview");
  });
});

describe("the Kit library's sections in the URL", () => {
  it("opens each section by name, Coverage by default", () => {
    expect(kitSectionFrom("playbook", true)).toBe("playbook");
    expect(kitSectionFrom("materials", false)).toBe("materials");
    expect(kitSectionFrom("battlecards", true)).toBe("battlecards");
    expect(kitSectionFrom(undefined, true)).toBe("coverage");
    expect(kitSectionFrom("nonsense", true)).toBe("coverage");
    expect(kitSectionFrom(["materials"], true)).toBe("materials");
  });

  it("has no Battlecards section while competitors are switched off", () => {
    expect(kitSectionFrom("battlecards", false)).toBe("coverage");
  });
});

describe("what a library dialog shows (?open=)", () => {
  it("reads an item or a new form", () => {
    expect(parseKitOpen("bc:c1")).toEqual({ kind: "bc", id: "c1" });
    expect(parseKitOpen("ans:cm9x_1-a")).toEqual({ kind: "ans", id: "cm9x_1-a" });
    expect(parseKitOpen("guide:g1")).toEqual({ kind: "guide", id: "g1" });
    expect(parseKitOpen("mat:m1")).toEqual({ kind: "mat", id: "m1" });
    expect(parseKitOpen("new-mat")).toEqual({ kind: "new", item: "mat" });
    expect(parseKitOpen("new-bc")).toEqual({ kind: "new", item: "bc" });
  });

  it("ignores anything else", () => {
    for (const raw of [null, undefined, "", "bc:", "x:1", "new-x", "bc:a b", "bc:<b>", "c1"]) {
      expect(parseKitOpen(raw)).toBeNull();
    }
    expect(parseKitOpen(`bc:${"a".repeat(65)}`)).toBeNull();
  });

  it("writes what it reads", () => {
    for (const raw of ["bc:c1", "ans:o1", "guide:g1", "mat:m1", "new-ans", "new-guide"]) {
      expect(kitOpenParam(parseKitOpen(raw)!)).toBe(raw);
    }
  });
});

describe("the old pages lead to the matching section", () => {
  it("sends Competitors to Battlecards, with the competitor still open", () => {
    expect(legacyKitHref("competitors", {})).toBe("/pipeline/kit?section=battlecards");
    expect(legacyKitHref("competitors", { open: "c1" })).toBe(
      "/pipeline/kit?section=battlecards&open=bc%3Ac1",
    );
    expect(legacyKitHref("competitors", { open: "new" })).toBe(
      "/pipeline/kit?section=battlecards&open=new-bc",
    );
  });

  it("sends Playbook to Playbook, keeping an open answer or guide", () => {
    expect(legacyKitHref("playbook", {})).toBe("/pipeline/kit?section=playbook");
    expect(legacyKitHref("playbook", { open: "o:o1" })).toBe(
      "/pipeline/kit?section=playbook&open=ans%3Ao1",
    );
    expect(legacyKitHref("playbook", { open: "g:g1" })).toBe(
      "/pipeline/kit?section=playbook&open=guide%3Ag1",
    );
    expect(legacyKitHref("playbook", { open: "new-objection" })).toBe(
      "/pipeline/kit?section=playbook&open=new-ans",
    );
    expect(legacyKitHref("playbook", { open: "new-guide" })).toBe(
      "/pipeline/kit?section=playbook&open=new-guide",
    );
  });

  it("sends Materials to Materials, keeping the open item and the product filter", () => {
    expect(legacyKitHref("materials", { open: "m1", product: "FIB" })).toBe(
      "/pipeline/kit?section=materials&open=mat%3Am1&product=FIB",
    );
    expect(legacyKitHref("materials", { open: "new" })).toBe(
      "/pipeline/kit?section=materials&open=new-mat",
    );
    expect(legacyKitHref("materials", { product: ["CLOUD", "FIB"] })).toBe(
      "/pipeline/kit?section=materials&product=CLOUD",
    );
  });

  it("drops what it cannot read rather than passing it on", () => {
    expect(legacyKitHref("materials", { open: "<script>", product: "not a code!" })).toBe(
      "/pipeline/kit?section=materials",
    );
    expect(legacyKitHref("playbook", { open: "o:" })).toBe("/pipeline/kit?section=playbook");
  });
});

describe("battlecards", () => {
  const card = {
    name: "Kafue Wireless",
    positioning: "Show the two data-centre halls and the four-hour fix.",
    strengths: "- Cheap\n- Fast to install",
    weaknesses: "Slow fixes outside Lusaka",
    questions: "",
  };

  it("reads one point per line, without bullets or numbers", () => {
    expect(bulletLines("- Cheap\n\u2022 Fast\n\n  * Local  \n1. Big\n2) Bold\n2026 budget")).toEqual([
      "Cheap",
      "Fast",
      "Local",
      "Big",
      "Bold",
      "2026 budget",
    ]);
    expect(bulletLines(null)).toEqual([]);
    expect(bulletLines("   \n ")).toEqual([]);
  });

  it("counts a battlecard as written once it says anything beyond the name", () => {
    expect(battlecardWritten({ positioning: "", strengths: "", weaknesses: "", questions: "" })).toBe(
      false,
    );
    expect(
      battlecardWritten({ positioning: "  ", strengths: "\n", weaknesses: "", questions: "" }),
    ).toBe(false);
    expect(battlecardWritten({ ...card, positioning: "", strengths: "" })).toBe(true);
  });

  it("copies as plain text a rep can paste, leaving out empty parts", () => {
    expect(battlecardText(card)).toBe(
      [
        "Kafue Wireless: battlecard",
        "",
        "How we win",
        "Show the two data-centre halls and the four-hour fix.",
        "",
        "They win on",
        "- Cheap",
        "- Fast to install",
        "",
        "They lose on",
        "- Slow fixes outside Lusaka",
      ].join("\n"),
    );
    expect(battlecardText({ ...card, positioning: "", strengths: "", weaknesses: "" })).toBe(
      "Kafue Wireless: battlecard",
    );
  });

  it("keeps the record against them from the head to head", () => {
    const h: HeadToHead = {
      met: { won: 2, closed: 5, rate: 0.4 },
      bySector: [
        { sector: "BANKING", won: 1, closed: 3, rate: 1 / 3 },
        { sector: "MINING", won: 1, closed: 2, rate: 0.5 },
      ],
      topLossReason: { reason: "Price", count: 2 },
    };
    expect(kitRecord(h)).toEqual({
      met: 5,
      won: 2,
      bySector: [
        { sector: "BANKING", won: 1, closed: 3 },
        { sector: "MINING", won: 1, closed: 2 },
      ],
      topLossReason: { reason: "Price", count: 2 },
    });
  });
});

describe("discovery questions", () => {
  it("copies a guide as a numbered list", () => {
    expect(guideText(["Who signs?", "When is the budget set?"])).toBe(
      "1. Who signs?\n2. When is the budget set?",
    );
    expect(guideText([])).toBe("");
  });
});

describe("materials to send on a deal", () => {
  const mat = (
    id: string,
    over: Partial<{
      sector: string | null;
      productCodes: string[];
      roles: ("ECONOMIC_BUYER" | "CHAMPION" | "TECHNICAL_BUYER")[];
      retired: boolean;
    }> = {},
  ) => ({
    id,
    title: id,
    sector: null,
    productCodes: [],
    roles: [],
    retired: false,
    ...over,
  });
  const items = [
    mat("general"),
    mat("bank", { sector: "BANKING" }),
    mat("fibre", { productCodes: ["FIB"] }),
    mat("fibre-cfo", { productCodes: ["FIB"], roles: ["ECONOMIC_BUYER"] }),
    mat("fibre-tech", { productCodes: ["FIB"], roles: ["TECHNICAL_BUYER"] }),
    mat("mining", { sector: "MINING" }),
    mat("cloud", { productCodes: ["CLOUD"] }),
    mat("old", { productCodes: ["FIB"], retired: true }),
  ];
  const deal = {
    sector: "BANKING",
    productCodes: ["FIB", "VOICE"],
    roles: ["ECONOMIC_BUYER" as const],
  };

  it("offers only what fits the deal's sector and products, never retired material", () => {
    expect(
      kitMaterials(items, deal)
        .map((m) => m.id)
        .sort(),
    ).toEqual(["bank", "fibre", "fibre-cfo", "fibre-tech", "general"]);
  });

  it("puts the closest first: sector, shared products, then a role on the committee", () => {
    expect(kitMaterials(items, deal).map((m) => m.id)).toEqual([
      "bank",
      "fibre-cfo",
      "fibre",
      "fibre-tech",
      "general",
    ]);
  });

  it("says why each one fits", () => {
    const byId = new Map(kitMaterials(items, deal).map((m) => [m.id, m.fit]));
    expect(byId.get("bank")).toEqual({ sector: true, products: [], roles: [], any: false });
    expect(byId.get("fibre-cfo")).toEqual({
      sector: false,
      products: ["FIB"],
      roles: ["ECONOMIC_BUYER"],
      any: false,
    });
    expect(byId.get("fibre-tech")?.roles).toEqual([]);
    expect(byId.get("general")).toEqual({ sector: false, products: [], roles: [], any: true });
  });

  it("offers nothing tied to a sector or product the deal does not have", () => {
    expect(
      kitMaterials(items, { sector: null, productCodes: [], roles: [] }).map((m) => m.id),
    ).toEqual(["general"]);
  });
});

describe("open deals for the coverage grid", () => {
  it("counts each deal once per product and per sector", () => {
    expect(
      openDealCounts([
        { productCodes: ["FIB", "VOICE"], sector: "BANKING" },
        { productCodes: ["FIB", "FIB"], sector: "BANKING" },
        { productCodes: [], sector: "MINING" },
        { productCodes: ["CLOUD"], sector: null },
      ]),
    ).toEqual({
      total: 4,
      byProduct: { FIB: 2, VOICE: 1, CLOUD: 1 },
      bySector: { BANKING: 2, MINING: 1 },
    });
  });
});

describe("the coverage grid", () => {
  const products = [
    { code: "FIB", name: "Fibre" },
    { code: "CLOUD", name: "Cloud" },
  ];
  const objections = [
    { productCode: "FIB", sector: null },
    { productCode: "FIB", sector: "BANKING" },
    { productCode: null, sector: "BANKING" },
    { productCode: null, sector: null },
  ];
  const guides = [
    { id: "g1", productCode: "FIB", stageKey: "QUALIFY", questions: ["a", "b"] },
    { id: "g2", productCode: "FIB", stageKey: "PROPOSE", questions: ["c"] },
    { id: "g3", productCode: "CLOUD", stageKey: "OLD_STAGE", questions: ["d"] },
  ];
  const materials = [
    { productCodes: ["FIB", "CLOUD"], sector: "BANKING", retired: false },
    { productCodes: [], sector: null, retired: false },
    { productCodes: ["CLOUD"], sector: null, retired: true },
  ];
  const openDeals = {
    total: 5,
    byProduct: { FIB: 3, CLOUD: 1 },
    bySector: { BANKING: 2, MINING: 1 },
  };
  const stages = ["QUALIFY", "DISCOVER", "PROPOSE"];

  it("shows, per product, its answers, the questions at each open stage and its materials", () => {
    const rows = coverageByProduct({
      products,
      stages,
      objections,
      guides,
      materials,
      openDeals,
    });
    expect(rows.map((r) => r.code)).toEqual(["FIB", "CLOUD", null]);
    expect(rows[0]).toEqual({
      code: "FIB",
      name: "Fibre",
      answers: 2,
      guides: [
        { stage: "QUALIFY", guideId: "g1", questions: 2 },
        { stage: "DISCOVER", guideId: null, questions: 0 },
        { stage: "PROPOSE", guideId: "g2", questions: 1 },
      ],
      materials: 1,
      openDeals: 3,
    });
    // A guide for a stage the pipeline no longer has is not a slot in the grid.
    expect(rows[1]!.guides.every((g) => g.guideId === null)).toBe(true);
    expect(rows[1]!.materials).toBe(1);
  });

  it("ends with what is tied to no product, which every deal sees", () => {
    const rows = coverageByProduct({
      products,
      stages,
      objections,
      guides,
      materials,
      openDeals,
    });
    expect(rows.at(-1)).toEqual({
      code: null,
      name: null,
      answers: 2,
      guides: [],
      materials: 1,
      openDeals: 5,
    });
  });

  it("shows, per sector, its answers and materials, with any archived sector still in use", () => {
    const rows = coverageBySector({
      sectors: [
        { key: "BANKING", archived: false },
        { key: "MINING", archived: false },
        { key: "RETAIL", archived: true },
        { key: "NGO", archived: true },
      ],
      objections: [...objections, { productCode: null, sector: "RETAIL" }],
      materials,
      openDeals,
    });
    expect(rows).toEqual([
      { sector: "BANKING", answers: 2, materials: 1, openDeals: 2 },
      { sector: "MINING", answers: 0, materials: 0, openDeals: 1 },
      { sector: "RETAIL", answers: 1, materials: 0, openDeals: 0 },
      { sector: null, answers: 2, materials: 1, openDeals: 5 },
    ]);
  });
});

describe("questions the kit could not answer", () => {
  it("says where each was asked", () => {
    expect(gapSource("chat")).toBe("asked Brutus");
    expect(gapSource("draft")).toBe("asked while drafting a reply");
    expect(gapSource("whatsapp")).toBe("asked on WhatsApp");
    expect(gapSource("WHATSAPP")).toBe("asked on WhatsApp");
    expect(gapSource("email")).toBe("asked by email");
    expect(gapSource("web_form")).toBe("asked on the web form");
    expect(gapSource("new_channel")).toBe("asked on new channel");
  });
});
