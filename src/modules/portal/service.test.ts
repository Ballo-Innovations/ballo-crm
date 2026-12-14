import { describe, expect, it } from "vitest";

import {
  changedFields,
  greetingName,
  linkState,
  portalExpiry,
  portalPath,
  portalUrl,
} from "./service";

// E21-17: portal links expire, can be withdrawn, and never carry more than the token.
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("linkState", () => {
  const link = { expiresAt: at("2026-04-09"), revokedAt: null };
  it("works until its expiry instant", () => {
    expect(linkState(link, at("2026-04-08"))).toBe("active");
    expect(linkState(link, new Date(at("2026-04-09").getTime() - 1))).toBe("active");
    expect(linkState(link, at("2026-04-09"))).toBe("expired");
  });

  it("is withdrawn whatever the date once revoked", () => {
    expect(linkState({ ...link, revokedAt: at("2026-03-12") }, at("2026-03-13"))).toBe("revoked");
    expect(linkState({ ...link, revokedAt: at("2026-03-12") }, at("2026-05-01"))).toBe("revoked");
  });
});

describe("addresses", () => {
  it("expires the chosen number of days after it is made", () => {
    expect(portalExpiry(at("2026-03-10"), 30)).toEqual(at("2026-04-09"));
  });

  it("puts only the token in the address, on the public host when known", () => {
    expect(portalPath("abc")).toBe("/portal/abc");
    expect(portalUrl("abc", "https://crm.example.test/")).toBe(
      "https://crm.example.test/portal/abc",
    );
    expect(portalUrl("abc", null)).toBe("/portal/abc");
    expect(portalUrl("abc", "not a url")).toBe("/portal/abc");
  });
});

describe("greetingName", () => {
  it("greets the person by first name, or by the account when there is no person", () => {
    expect(greetingName({ firstName: " Ruth ", lastName: "Banda" }, "Banda household")).toBe(
      "Ruth",
    );
    expect(greetingName(null, "Banda household")).toBe("Banda household");
    expect(greetingName({ firstName: "", lastName: "" }, "Banda household")).toBe(
      "Banda household",
    );
  });
});

describe("changedFields", () => {
  it("names the fields that differ, treating blank and missing alike", () => {
    expect(
      changedFields(
        { firstName: "Ruth", lastName: "Banda", email: null, phone: "260971234567" },
        { firstName: "Ruth", lastName: "Phiri", email: "ruth@example.test", phone: "260971234567" },
      ),
    ).toEqual(["lastName", "email"]);
    expect(changedFields({ email: null }, { email: null })).toEqual([]);
  });
});
