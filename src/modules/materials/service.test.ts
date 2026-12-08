import { describe, expect, it } from "vitest";

import {
  LINK_CODE,
  downloadName,
  fileTypeOf,
  fitScore,
  materialFits,
  materialMessage,
  materialsForDeal,
  materialsForProduct,
  materialsForRole,
  withLink,
  type MaterialCore,
} from "./service";
import { materialMetaSchema, sendMaterialSchema } from "./types";

const m = (over: Partial<MaterialCore> & { id: string }): MaterialCore => ({
  title: over.id,
  sector: null,
  productCodes: [],
  retired: false,
  ...over,
});

const items = [
  m({ id: "general" }),
  m({ id: "bank", sector: "BANKING" }),
  m({ id: "fibre", productCodes: ["FIB"] }),
  m({ id: "bank-fibre", sector: "BANKING", productCodes: ["FIB", "VOICE"] }),
  m({ id: "mine", sector: "MINING" }),
  m({ id: "cloud", productCodes: ["CLOUD"] }),
  m({ id: "old", productCodes: ["FIB"], retired: true }),
];

describe("which material fits a deal (E15-09)", () => {
  const bankFibre = { sector: "BANKING" as const, productCodes: ["FIB", "VOICE"] };

  it("offers untied items everywhere and tied ones only on a matching sector or product", () => {
    expect(items.filter((x) => materialFits(x, bankFibre)).map((x) => x.id)).toEqual([
      "general",
      "bank",
      "fibre",
      "bank-fibre",
    ]);
    expect(
      items.filter((x) => materialFits(x, { sector: "RETAIL", productCodes: [] })).map((x) => x.id),
    ).toEqual(["general"]);
  });

  it("never offers retired material", () => {
    expect(materialFits(items[6]!, bankFibre)).toBe(false);
    expect(materialsForProduct(items, "FIB").map((x) => x.id)).toEqual(["fibre", "bank-fibre"]);
  });

  it("puts the closest match first: sector 2, each shared product 1, then by title", () => {
    expect(fitScore(items[3]!, bankFibre)).toBe(4);
    expect(materialsForDeal(items, bankFibre).map((x) => x.id)).toEqual([
      "bank-fibre",
      "bank",
      "fibre",
      "general",
    ]);
  });
});

describe("sending", () => {
  it("starts from a message with the link in it, shorter for SMS", () => {
    expect(materialMessage("Bank case study", "Ruth", "SMS")).toBe(
      'Hello Ruth, here is "Bank case study": {link}',
    );
    expect(materialMessage("Datasheet", "", "EMAIL")).toMatch(/^Hello,\n\n[\s\S]*\{link\}/);
    expect(withLink("See {link} today", "https://x/m/a")).toBe("See https://x/m/a today");
    expect(withLink("See this", "https://x/m/a")).toBe("See this\nhttps://x/m/a");
  });

  it("needs a contact and a message unless only making a link", () => {
    expect(sendMaterialSchema.safeParse({ channel: "LINK" }).success).toBe(true);
    const r = sendMaterialSchema.safeParse({ channel: "EMAIL" });
    expect(r.success).toBe(false);
    expect(
      sendMaterialSchema.safeParse({ channel: "SMS", contactId: "c", message: "x".repeat(481) })
        .success,
    ).toBe(false);
  });

  it("link codes are 12 letters and digits", () => {
    expect(LINK_CODE.test("abcDEF234xyz")).toBe(true);
    expect(LINK_CODE.test("short")).toBe(false);
    expect(LINK_CODE.test("../../etc/pa")).toBe(false);
  });
});

describe("the item form and file names", () => {
  it("needs a title and kind; products are de-duplicated", () => {
    expect(materialMetaSchema.safeParse({ title: " ", kind: "DATASHEET" }).success).toBe(false);
    expect(materialMetaSchema.safeParse({ title: "x", kind: "POSTER" }).success).toBe(false);
    expect(
      materialMetaSchema.parse({
        title: "x",
        kind: "CASE_STUDY",
        sector: "",
        productCodes: ["A", "A"],
      }),
    ).toMatchObject({ sector: null, productCodes: ["A"] });
  });

  it("names a download from the title and the stored type", () => {
    expect(fileTypeOf("application/pdf")).toEqual({ label: "PDF", ext: "pdf" });
    expect(fileTypeOf("application/zip")).toEqual({ label: "File", ext: "bin" });
    expect(downloadName('Bank: "case" study', "application/pdf")).toBe("Bank case study.pdf");
    expect(downloadName("///", "image/png")).toBe("material.png");
  });
});

describe("material for a committee role (role briefs)", () => {
  const item = (
    title: string,
    kind: "CASE_STUDY" | "DATASHEET" | "PRESENTATION" | "OTHER",
    roles: ("ECONOMIC_BUYER" | "TECHNICAL_BUYER")[] = [],
    extra: Partial<{ sector: "RETAIL" | null; productCodes: string[]; retired: boolean }> = {},
  ) => ({
    id: title,
    title,
    kind,
    roles,
    sector: null,
    productCodes: [] as string[],
    retired: false,
    ...extra,
  });
  const deal = { sector: "RETAIL" as const, productCodes: ["COLO"] };

  it("offers items for the role or for anyone, never items for another role", () => {
    const out = materialsForRole(
      [
        item("Specs", "DATASHEET", ["TECHNICAL_BUYER"]),
        item("Any", "OTHER"),
        item("ROI", "CASE_STUDY", ["ECONOMIC_BUYER"]),
      ],
      deal,
      "ECONOMIC_BUYER",
      ["CASE_STUDY", "PRESENTATION"],
    );
    expect(out.map((m) => m.title)).toEqual(["ROI", "Any"]);
  });

  it("puts items written for the role first, then the kinds the role trusts, then deal fit", () => {
    const out = materialsForRole(
      [
        item("B deck", "PRESENTATION"),
        item("A sheet", "DATASHEET"),
        item("C study", "CASE_STUDY", [], { sector: "RETAIL" }),
        item("D study", "CASE_STUDY"),
        item("Z tagged", "OTHER", ["ECONOMIC_BUYER"]),
      ],
      deal,
      "ECONOMIC_BUYER",
      ["CASE_STUDY", "PRESENTATION"],
    );
    expect(out.map((m) => m.title)).toEqual([
      "Z tagged",
      "C study",
      "D study",
      "B deck",
      "A sheet",
    ]);
  });

  it("still drops retired items and items for other sectors or products", () => {
    const out = materialsForRole(
      [
        item("Old", "CASE_STUDY", [], { retired: true }),
        item("Bank", "CASE_STUDY", [], { productCodes: ["FIBRE"] }),
      ],
      deal,
      "ECONOMIC_BUYER",
      ["CASE_STUDY"],
    );
    expect(out).toEqual([]);
  });
});
