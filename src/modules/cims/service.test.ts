import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { leavesNoAdmin } from "./service";
import { newUserSchema, userChangeSchema } from "./types";

// E8-01: Users & Roles.

describe("leavesNoAdmin (the last ADMIN cannot be demoted or deactivated)", () => {
  const users = [
    { id: "a1", role: "ADMIN" as const, active: true },
    { id: "a2", role: "ADMIN" as const, active: false },
    { id: "r1", role: "REP" as const, active: true },
  ];
  it("refuses to demote or deactivate the only active admin", () => {
    expect(leavesNoAdmin(users, "a1", { role: "MANAGER" })).toBe(true);
    expect(leavesNoAdmin(users, "a1", { active: false })).toBe(true);
  });
  it("allows it when another active admin remains", () => {
    const two = [...users, { id: "a3", role: "ADMIN" as const, active: true }];
    expect(leavesNoAdmin(two, "a1", { role: "REP" })).toBe(false);
  });
  it("does not care about changes to other users", () => {
    expect(leavesNoAdmin(users, "r1", { active: false })).toBe(false);
    expect(leavesNoAdmin(users, "a1", { role: "ADMIN" })).toBe(false);
  });
});

function fields(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.fields ?? {};
    throw e;
  }
  throw new Error("expected a validation error");
}

describe("newUserSchema", () => {
  const ok = {
    name: "Lombe Tembo",
    email: " Lombe@Compass.ZM ",
    role: "REP",
    teamId: "lusaka",
    password: "long-enough-1",
  };
  it("normalises the email and keeps the rest", () => {
    expect(parseInput(newUserSchema, ok)).toMatchObject({
      email: "lombe@compass.zm",
      role: "REP",
      teamId: "lusaka",
    });
  });
  it("explains each bad field", () => {
    const f = fields(() =>
      parseInput(newUserSchema, {
        ...ok,
        name: "",
        email: "nope",
        role: "BOSS",
        password: "short",
      }),
    );
    expect(f).toMatchObject({
      name: "Enter the person's name.",
      email: "Enter a valid email, like name@company.zm.",
      role: "Pick a role.",
      password: "Use at least 10 characters.",
    });
  });
});

describe("userChangeSchema", () => {
  it("takes a role or an active flag", () => {
    expect(parseInput(userChangeSchema, { role: "MANAGER" })).toEqual({ role: "MANAGER" });
    expect(parseInput(userChangeSchema, { active: "false" })).toEqual({ active: false });
  });
});
