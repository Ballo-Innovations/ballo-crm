import { describe, expect, it } from "vitest";

import { qrMatrix, qrSvgPath } from "./qr";

// E21-13: the check-in QR code. Decoding was checked with a real reader (zxing) while building;
// these pin the shape so a change to the encoder is noticed.

describe("qrMatrix", () => {
  it("picks the smallest version that fits", () => {
    expect(qrMatrix("hi").length).toBe(21); // version 1
    expect(qrMatrix(`https://crm.example.org/checkin/${"a".repeat(40)}`).length).toBe(37); // version 5
  });

  it("draws the three finder patterns", () => {
    const g = qrMatrix("hi");
    const n = g.length;
    for (const [x, y] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ] as const) {
      expect(g[y]!.slice(x, x + 7)).toEqual(new Array(7).fill(true));
      expect(g[y + 1]!.slice(x, x + 7)).toEqual([true, false, false, false, false, false, true]);
      expect(g[y + 3]!.slice(x, x + 7)).toEqual([true, false, true, true, true, false, true]);
    }
  });

  it("is the same every time for the same text", () => {
    expect(qrSvgPath("same")).toEqual(qrSvgPath("same"));
    expect(qrSvgPath("hi").size).toBe(29);
  });
});
