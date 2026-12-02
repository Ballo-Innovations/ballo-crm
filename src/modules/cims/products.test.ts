import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { productInputSchema } from "./types";

// First-run audit: the product catalogue came only from the seed, so a fresh workspace had no
// products for services, recommendations or demos, and no way to add one.

describe("productInputSchema", () => {
  it("upper-cases the code and takes the list price in kwacha, stored in ngwee", () => {
    expect(
      parseInput(productInputSchema, {
        code: " voice ",
        name: " Business Voice ",
        category: "Connectivity",
        listPrice: "K48,000",
      }),
    ).toEqual({
      code: "VOICE",
      name: "Business Voice",
      category: "Connectivity",
      listPrice: 4_800_000,
    });
  });

  it("names each field that is wrong", () => {
    try {
      parseInput(productInputSchema, {
        code: "no spaces!",
        name: "",
        category: "",
        listPrice: "lots",
      });
      throw new Error("expected a validation error");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect(Object.keys((e as AppError).fields ?? {}).sort()).toEqual([
        "category",
        "code",
        "listPrice",
        "name",
      ]);
    }
  });
});
