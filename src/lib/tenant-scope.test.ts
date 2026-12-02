import { describe, expect, it } from "vitest";

import { isTenantModel, scopeArgs } from "./tenant-scope";

// ADR-005: every read and write on a business table is pinned to one organisation.
const ORG = "org_a";

describe("isTenantModel", () => {
  it("covers every table that belongs to an organisation", () => {
    expect(isTenantModel("Account")).toBe(true);
    expect(isTenantModel("AuditLog")).toBe(true);
    expect(isTenantModel("Membership")).toBe(true);
    expect(isTenantModel("Invite")).toBe(true);
  });

  it("leaves the platform's own tables alone", () => {
    expect(isTenantModel("User")).toBe(false);
    expect(isTenantModel("Organisation")).toBe(false);
  });
});

describe("scopeArgs - reads", () => {
  it.each(["findMany", "findFirst", "findUnique", "count", "aggregate", "groupBy"])(
    "%s is filtered to the organisation",
    (operation) => {
      const args = scopeArgs("Account", operation, { where: { id: "a1" } }, ORG);
      expect(args.where).toEqual({ id: "a1", organisationId: ORG });
    },
  );

  it("adds the filter when there is no where at all", () => {
    expect(scopeArgs("Account", "findMany", undefined, ORG)).toEqual({
      where: { organisationId: ORG },
    });
  });

  it("cannot be widened by a caller naming another organisation", () => {
    const args = scopeArgs("Account", "findMany", { where: { organisationId: "org_b" } }, ORG);
    expect(args.where).toEqual({ organisationId: ORG });
  });

  it("leaves the organisations table untouched", () => {
    const args = { where: { slug: "acme" } };
    expect(scopeArgs("Organisation", "findUnique", args, ORG)).toEqual(args);
  });

  // People are platform-wide, but an organisation may only see its own members.
  it("shows only the organisation's members when reading users", () => {
    const args = scopeArgs("User", "findMany", { where: { id: { in: ["u1"] } } }, ORG);
    expect(args.where).toEqual({
      AND: [{ id: { in: ["u1"] } }, { memberships: { some: { organisationId: ORG } } }],
    });
  });

  it("applies the member filter to a user read with no where", () => {
    expect(scopeArgs("User", "count", undefined, ORG).where).toEqual({
      AND: [{}, { memberships: { some: { organisationId: ORG } } }],
    });
  });

  it("does not stamp an organisation on a new user", () => {
    const args = scopeArgs("User", "create", { data: { email: "a@b.c" } }, ORG);
    expect(args.data).toEqual({ email: "a@b.c" });
  });
});

describe("scopeArgs - writes", () => {
  it.each(["update", "updateMany", "delete", "deleteMany"])("%s is filtered", (operation) => {
    const args = scopeArgs("Lead", operation, { where: { id: "l1" }, data: {} }, ORG);
    expect(args.where).toEqual({ id: "l1", organisationId: ORG });
  });

  it("create stamps the organisation", () => {
    const args = scopeArgs("Lead", "create", { data: { company: "Acme" } }, ORG);
    expect(args.data).toEqual({ company: "Acme", organisationId: ORG });
  });

  it("create overrides an organisation passed by the caller", () => {
    const args = scopeArgs("Lead", "create", { data: { organisationId: "org_b" } }, ORG);
    expect(args.data).toEqual({ organisationId: ORG });
  });

  it("create that connects relations stamps through the relation", () => {
    const args = scopeArgs(
      "Contact",
      "create",
      { data: { firstName: "N", account: { connect: { id: "a1" } } } },
      ORG,
    );
    expect(args.data).toEqual({
      firstName: "N",
      account: { connect: { id: "a1" } },
      organisation: { connect: { id: ORG } },
    });
  });

  it("createMany stamps every row", () => {
    const args = scopeArgs(
      "Lead",
      "createMany",
      { data: [{ company: "A" }, { company: "B" }] },
      ORG,
    );
    expect(args.data).toEqual([
      { company: "A", organisationId: ORG },
      { company: "B", organisationId: ORG },
    ]);
  });

  it("upsert filters the lookup and stamps the create", () => {
    const args = scopeArgs(
      "AccountPlan",
      "upsert",
      { where: { accountId: "a1" }, create: { accountId: "a1" }, update: {} },
      ORG,
    );
    expect(args.where).toEqual({ accountId: "a1", organisationId: ORG });
    expect(args.create).toEqual({ accountId: "a1", organisationId: ORG });
  });

  it("stamps records created inside a parent write", () => {
    const args = scopeArgs(
      "Account",
      "create",
      {
        data: {
          name: "Acme",
          contacts: { create: [{ firstName: "A" }, { firstName: "B" }] },
          events: { createMany: { data: [{ title: "Call" }] } },
          accountPlan: { create: { objectives: "x" } },
        },
      },
      ORG,
    );
    const data = args.data as Record<string, Record<string, unknown>>;
    expect(data.contacts.create).toEqual([
      { firstName: "A", organisationId: ORG },
      { firstName: "B", organisationId: ORG },
    ]);
    expect(data.events.createMany).toEqual({ data: [{ title: "Call", organisationId: ORG }] });
    expect(data.accountPlan.create).toEqual({ objectives: "x", organisationId: ORG });
  });

  it("keeps the plain organisation id on a parent that only creates children", () => {
    const args = scopeArgs(
      "Account",
      "create",
      { data: { name: "Acme", ownerId: "u1", subscriptions: { create: [{ productCode: "P" }] } } },
      ORG,
    );
    const data = args.data as Record<string, unknown>;
    expect(data.organisationId).toBe(ORG);
    expect(data.organisation).toBeUndefined();
  });

  it("stamps records created inside an update", () => {
    const args = scopeArgs(
      "Opportunity",
      "update",
      { where: { id: "o1" }, data: { scoreHistory: { create: { score: 5, grade: "GOLD" } } } },
      ORG,
    );
    const data = args.data as Record<string, Record<string, unknown>>;
    expect(data.scoreHistory.create).toEqual({ score: 5, grade: "GOLD", organisationId: ORG });
  });

  it("does not change the caller's arguments", () => {
    const original = { where: { id: "a1" } };
    scopeArgs("Account", "findMany", original, ORG);
    expect(original).toEqual({ where: { id: "a1" } });
  });
});
