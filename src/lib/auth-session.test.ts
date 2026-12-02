import { Role as PrismaRole } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import {
  ROLES,
  authorizeCredentials,
  pickMembership,
  sessionUserFromToken,
  withMembershipClaims,
  withUserClaims,
} from "./auth-session";

// E0-04: credentials login, and the role travels in the session.

const george = {
  id: "usr_1",
  email: "george@ballo.test",
  name: "George M.",
  password: "$2b$10$hash",
  lastOrganisationId: null as string | null,
  memberships: [
    { organisationId: "org_a", role: "ADMIN" as const, teamId: "lusaka" as string | null },
  ] as Array<{
    organisationId: string;
    role: "ADMIN" | "REP";
    teamId: string | null;
    active?: boolean;
    suspended?: boolean;
  }>,
};

function deps(found: typeof george | null, passwordOk: boolean) {
  return {
    findUserByEmail: vi.fn(async () => found),
    verifyPassword: vi.fn(async () => passwordOk),
  };
}

describe("authorizeCredentials", () => {
  it("returns the user with their role for the right email and password", async () => {
    const d = deps(george, true);
    await expect(
      authorizeCredentials({ email: "george@ballo.test", password: "secret" }, d),
    ).resolves.toEqual({
      id: "usr_1",
      email: "george@ballo.test",
      name: "George M.",
      organisationId: "org_a",
      role: "ADMIN",
      teamId: "lusaka",
    });
    expect(d.verifyPassword).toHaveBeenCalledWith("secret", "$2b$10$hash");
  });

  it("matches the email without caring about case or spaces", async () => {
    const d = deps(george, true);
    await authorizeCredentials({ email: "  George@Ballo.TEST ", password: "secret" }, d);
    expect(d.findUserByEmail).toHaveBeenCalledWith("george@ballo.test");
  });

  it("rejects a wrong password", async () => {
    await expect(
      authorizeCredentials({ email: "george@ballo.test", password: "nope" }, deps(george, false)),
    ).resolves.toBeNull();
  });

  it("rejects an unknown email without checking a password", async () => {
    const d = deps(null, true);
    await expect(
      authorizeCredentials({ email: "nobody@ballo.test", password: "secret" }, d),
    ).resolves.toBeNull();
    expect(d.verifyPassword).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ email: "not-an-email", password: "secret" }],
    [{ email: "george@ballo.test", password: "" }],
    [{ email: "george@ballo.test" }],
    [null],
  ])("rejects malformed input %j without touching the database", async (input) => {
    const d = deps(george, true);
    await expect(authorizeCredentials(input, d)).resolves.toBeNull();
    expect(d.findUserByEmail).not.toHaveBeenCalled();
  });
});

describe("ROLES", () => {
  it("matches the Prisma Role enum exactly", () => {
    expect([...ROLES].sort()).toEqual(Object.values(PrismaRole).sort());
  });
});

describe("role claim", () => {
  it("puts the user's id and role on the token at sign-in", () => {
    const token = withUserClaims(
      { sub: "usr_1" },
      { id: "usr_1", organisationId: "org_a", role: "MANAGER", teamId: "copperbelt" },
    );
    expect(token).toMatchObject({
      uid: "usr_1",
      org: "org_a",
      role: "MANAGER",
      teamId: "copperbelt",
    });
  });

  it("leaves the token alone on later requests (no user passed)", () => {
    const token = { sub: "usr_1", uid: "usr_1", role: "REP" };
    expect(withUserClaims(token, undefined)).toBe(token);
  });

  it("reads the session user, role included, back from the token", () => {
    expect(
      sessionUserFromToken({
        uid: "usr_1",
        org: "org_a",
        role: "LEGAL",
        teamId: "lusaka",
        email: "l@ballo.test",
        name: "Lee",
      }),
    ).toEqual({
      id: "usr_1",
      email: "l@ballo.test",
      name: "Lee",
      organisationId: "org_a",
      role: "LEGAL",
      teamId: "lusaka",
    });
  });

  it("reads a missing team as no team (null)", () => {
    expect(
      sessionUserFromToken({
        uid: "usr_1",
        org: "org_a",
        role: "REP",
        email: "r@b.test",
        name: "R",
      }),
    ).toMatchObject({ teamId: null });
  });

  it.each([
    [{ uid: "usr_1", org: "org_a", email: "a@b.test", name: "A" }],
    [{ uid: "usr_1", org: "org_a", role: "SUPERUSER", email: "a@b.test", name: "A" }],
    [{ org: "org_a", role: "ADMIN", email: "a@b.test", name: "A" }],
    // ADR-005: a session must name its organisation (a token from before multi-tenancy does not).
    [{ uid: "usr_1", role: "ADMIN", email: "a@b.test", name: "A" }],
    [null],
  ])("treats a token without a valid id, organisation and role as signed out: %j", (token) => {
    expect(sessionUserFromToken(token)).toBeNull();
  });
});

// E8-01: a deactivated user cannot log in. Since ADR-005 that is per organisation.
describe("authorizeCredentials for a deactivated user", () => {
  it("refuses the right email and password once their only membership is deactivated", async () => {
    const d = {
      findUserByEmail: vi.fn(async () => ({
        ...george,
        memberships: [{ ...george.memberships[0]!, active: false }],
      })),
      verifyPassword: vi.fn(async () => true),
    };
    await expect(
      authorizeCredentials({ email: "george@ballo.test", password: "secret" }, d),
    ).resolves.toBeNull();
  });
});

// ADR-005: one email can belong to several organisations.
describe("several organisations", () => {
  const a = { organisationId: "org_a", role: "ADMIN" as const, teamId: null };
  const b = { organisationId: "org_b", role: "REP" as const, teamId: "north" };

  it("signs in to the organisation used last", async () => {
    const d = deps({ ...george, lastOrganisationId: "org_b", memberships: [a, b] }, true);
    await expect(
      authorizeCredentials({ email: "george@ballo.test", password: "secret" }, d),
    ).resolves.toMatchObject({ organisationId: "org_b", role: "REP", teamId: "north" });
  });

  it("signs in to the first organisation when none was used before", () => {
    expect(pickMembership([a, b], null)).toBe(a);
  });

  it("skips an organisation the user was deactivated in, even if it was used last", () => {
    expect(pickMembership([{ ...a, active: false }, b], "org_a")).toBe(b);
  });

  it("skips a suspended organisation", () => {
    expect(pickMembership([{ ...a, suspended: true }, b], "org_a")).toBe(b);
  });

  it("opens nothing for someone with no memberships", async () => {
    expect(pickMembership([], "org_a")).toBeNull();
    const d = deps({ ...george, memberships: [] }, true);
    await expect(
      authorizeCredentials({ email: "george@ballo.test", password: "secret" }, d),
    ).resolves.toBeNull();
  });

  it("switching replaces the organisation, role and team and keeps the person", () => {
    const token = withMembershipClaims(
      { uid: "usr_1", org: "org_a", role: "ADMIN", teamId: null, email: "g@b.test" },
      b,
    );
    expect(token).toEqual({
      uid: "usr_1",
      org: "org_b",
      role: "REP",
      teamId: "north",
      email: "g@b.test",
    });
  });
});
