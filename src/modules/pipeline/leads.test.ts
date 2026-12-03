import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import {
  canEditLead,
  leadAge,
  leadListToQuery,
  parseLeadListParams,
  resolveLeadOwner,
} from "./service";
import { leadInputSchema } from "./types";

// E1-01: leads list + create/edit + status.

describe("leadInputSchema", () => {
  it("trims, normalises the phone and turns blanks into null", () => {
    expect(
      parseInput(leadInputSchema, {
        company: " Kafue Valley Foods ",
        contactName: "Ruth Phiri",
        email: "",
        phone: "0977 123 456",
        sector: "RETAIL",
        source: "Website",
        status: "CONTACTED",
        notes: " ",
      }),
    ).toEqual({
      company: "Kafue Valley Foods",
      contactName: "Ruth Phiri",
      email: null,
      phone: "+260977123456",
      sector: "RETAIL",
      source: "Website",
      status: "CONTACTED",
      notes: null,
    });
  });

  it("defaults the status to New and the sector to none", () => {
    expect(
      parseInput(leadInputSchema, { company: "A", contactName: "B", sector: "", status: "" }),
    ).toMatchObject({ status: "NEW", sector: null });
  });

  it("gives one plain message per bad field, and refuses CONVERTED by hand", () => {
    let err: unknown;
    try {
      parseInput(leadInputSchema, {
        company: "",
        contactName: "",
        email: "nope",
        phone: "1",
        // Not a sector key at all. Whether a well-formed key is one of the organisation's own
        // sectors is checked when the lead is saved (E12-15, sectors.int.test.ts).
        sector: "pirates!",
        status: "CONVERTED",
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).fields).toEqual({
      company: "Enter the company name.",
      contactName: "Enter a contact name.",
      email: "Enter a valid email, like name@company.zm.",
      phone: "Enter a phone number, like 97 123 4567.",
      sector: "Pick a sector from the list.",
      status: "Pick New, Contacted, Qualified or Disqualified. Converting has its own button.",
    });
  });
});

describe("parseLeadListParams", () => {
  it("defaults to everything, newest first, 25 a page", () => {
    expect(parseLeadListParams({})).toEqual({
      q: "",
      status: [],
      sector: [],
      page: 1,
      pageSize: 25,
    });
  });

  it("reads search, status and sector filters and paging, dropping unknown values", () => {
    expect(
      parseLeadListParams({
        q: " ruth ",
        status: "NEW,QUALIFIED,LOST",
        sector: "RETAIL",
        page: "2",
      }),
    ).toEqual({
      q: "ruth",
      status: ["NEW", "QUALIFIED"],
      sector: ["RETAIL"],
      page: 2,
      pageSize: 25,
    });
  });

  it("round-trips through the URL, leaving defaults out", () => {
    const p = parseLeadListParams({ status: "CONTACTED", q: "kafue" });
    expect(leadListToQuery(parseLeadListParams({}))).toEqual({});
    expect(parseLeadListParams(leadListToQuery(p))).toEqual(p);
  });
});

describe("leadAge", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  it.each([
    ["2026-11-26T09:00:00Z", "Today"],
    ["2026-11-25T09:00:00Z", "1 day"],
    ["2026-11-12T09:00:00Z", "14 days"],
  ])("%s -> %s", (created, age) => {
    expect(leadAge(new Date(created), now)).toBe(age);
  });
});

describe("canEditLead", () => {
  const rep = { id: "r1", role: "REP" as const };
  it("lets a rep edit their own lead and the unassigned pool, not a teammate's", () => {
    expect(canEditLead(rep, { ownerId: "r1" })).toBe(true);
    expect(canEditLead(rep, { ownerId: null })).toBe(true);
    expect(canEditLead(rep, { ownerId: "r2" })).toBe(false);
  });
  it("lets managers edit any lead and stops marketing", () => {
    expect(canEditLead({ id: "m", role: "MANAGER" }, { ownerId: "r2" })).toBe(true);
    expect(canEditLead({ id: "k", role: "MARKETING" }, { ownerId: null })).toBe(false);
  });
  it("closes converted leads to everyone", () => {
    expect(canEditLead({ id: "a", role: "ADMIN" }, { ownerId: null, status: "CONVERTED" })).toBe(
      false,
    );
  });
});

// First-run audit: a manager's or admin's lead went to the pool with no way to assign it.
describe("resolveLeadOwner", () => {
  const rep = { id: "rep", role: "REP" as const };
  const manager = { id: "mgr", role: "MANAGER" as const };
  const admin = { id: "adm", role: "ADMIN" as const };

  it("gives a rep's new lead to the rep and ignores any owner they send", () => {
    expect(resolveLeadOwner(rep, undefined, undefined)).toBe("rep");
    expect(resolveLeadOwner(rep, undefined, "someone-else")).toBe("rep");
  });

  it("puts a manager's or admin's new lead in the pool unless they pick an owner", () => {
    expect(resolveLeadOwner(manager, undefined, undefined)).toBeNull();
    expect(resolveLeadOwner(admin, undefined, "rep")).toBe("rep");
    expect(resolveLeadOwner(manager, undefined, null)).toBeNull();
  });

  it("lets a manager or admin reassign or unassign an existing lead", () => {
    expect(resolveLeadOwner(manager, "rep", "other-rep")).toBe("other-rep");
    expect(resolveLeadOwner(admin, "rep", null)).toBeNull();
    expect(resolveLeadOwner(admin, "rep", undefined)).toBe("rep");
  });

  it("keeps a rep from moving a lead, but a rep picking up a pool lead owns it", () => {
    expect(resolveLeadOwner(rep, "rep", "other-rep")).toBe("rep");
    expect(resolveLeadOwner(rep, null, undefined)).toBe("rep");
  });
});

describe("leadInputSchema owner", () => {
  const base = { company: "A", contactName: "B" };
  it("leaves the owner out when it is not sent, and reads blank as unassigned", () => {
    expect(parseInput(leadInputSchema, base).ownerId).toBeUndefined();
    expect(parseInput(leadInputSchema, { ...base, ownerId: "" }).ownerId).toBeNull();
    expect(parseInput(leadInputSchema, { ...base, ownerId: "u1" }).ownerId).toBe("u1");
  });
});
