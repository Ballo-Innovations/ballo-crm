import { describe, expect, it } from "vitest";

import {
  accountDealCreated,
  contractSigned,
  dealAssigned,
  dealStageChanged,
  dealUpdated,
  insightNotice,
  leadAssigned,
  leadBackFromNurture,
  leadConverted,
  shouldNotify,
  taskAssigned,
  taskDue,
  unreadBadge,
} from "./service";

const deal = { id: "d1", name: "Colocation, 2 racks", ownerId: "owner" };
const actor = { name: "Chanda Mwila" };

describe("shouldNotify", () => {
  it("tells the recipient about someone else's action", () => {
    expect(shouldNotify("owner", "manager")).toBe(true);
    expect(shouldNotify("owner", null)).toBe(true);
  });
  it("never tells the actor about their own action, nor nobody", () => {
    expect(shouldNotify("owner", "owner")).toBe(false);
    expect(shouldNotify(null, "manager")).toBe(false);
    expect(shouldNotify(undefined, undefined)).toBe(false);
  });
});

describe("unreadBadge", () => {
  it("shows nothing at zero and caps at 9+", () => {
    expect(unreadBadge(0)).toBeNull();
    expect(unreadBadge(-1)).toBeNull();
    expect(unreadBadge(3)).toBe("3");
    expect(unreadBadge(9)).toBe("9");
    expect(unreadBadge(10)).toBe("9+");
  });
});

describe("deal notifications", () => {
  it("stage moves name the stages and the person and link to the deal", () => {
    expect(dealStageChanged(deal, "PROPOSE", "NEGOTIATE", actor)).toEqual({
      userId: "owner",
      kind: "DEAL_STAGE_CHANGED",
      title: "Colocation, 2 racks moved",
      body: "Chanda Mwila moved it from Propose to Negotiate.",
      href: "/pipeline?open=d1",
    });
  });
  it("says won and lost in words", () => {
    expect(dealStageChanged(deal, "NEGOTIATE", "CLOSED_WON", actor).title).toBe(
      "Colocation, 2 racks marked won",
    );
    expect(dealStageChanged(deal, "NEGOTIATE", "CLOSED_LOST", actor).title).toBe(
      "Colocation, 2 racks marked lost",
    );
  });
  it("edits go to the owner", () => {
    expect(dealUpdated(deal, actor)).toMatchObject({
      userId: "owner",
      kind: "DEAL_UPDATED",
      body: "Chanda Mwila changed the deal's details.",
    });
  });
  it("a new deal on an account goes to the account owner", () => {
    expect(
      accountDealCreated(
        { id: "d2", name: "SD-WAN" },
        { name: "Kafue Foods", ownerId: "acc" },
        actor,
      ),
    ).toEqual({
      userId: "acc",
      kind: "ACCOUNT_DEAL_CREATED",
      title: "New deal on Kafue Foods",
      body: "Chanda Mwila opened SD-WAN.",
      href: "/pipeline?open=d2",
    });
  });
});

describe("lead notifications", () => {
  it("a routed lead names its channel and links to the lead", () => {
    const n = leadAssigned({ id: "l1", company: "Kafue Foods", ownerId: "rep" }, "WEB_FORM");
    expect(n).toEqual({
      userId: "rep",
      kind: "LEAD_ASSIGNED",
      title: "New lead: Kafue Foods",
      body: "It came in through the website form and was routed to you.",
      href: "/leads?open=l1",
    });
    expect(leadAssigned({ id: "l1", company: "X", ownerId: null }, "EMAIL").body).toContain(
      "email",
    );
  });
  it("a converted lead tells its owner where the deal is", () => {
    expect(leadConverted({ company: "Kafue Foods", ownerId: "rep" }, "d9", actor)).toEqual({
      userId: "rep",
      kind: "LEAD_CONVERTED",
      title: "Kafue Foods became a deal",
      body: "Chanda Mwila converted your lead into an opportunity.",
      href: "/pipeline?open=d9",
    });
  });
});

describe("insightNotice", () => {
  const insight = {
    title: "At risk",
    body: "Usage fell.",
    severity: "WARNING",
    linkHref: "/accounts?open=a",
  };
  it("pings the owner about warnings and opportunities", () => {
    expect(insightNotice(insight, "owner")).toEqual({
      userId: "owner",
      kind: "INSIGHT",
      title: "At risk",
      body: "Usage fell.",
      href: "/accounts?open=a",
    });
    expect(insightNotice({ ...insight, severity: "OPPORTUNITY", linkHref: null }, "o")?.href).toBe(
      "/intelligence",
    );
  });
  it("keeps plain info and unowned insights out of the bell", () => {
    expect(insightNotice({ ...insight, severity: "INFO" }, "owner")).toBeNull();
    expect(insightNotice(insight, null)).toBeNull();
  });
});

describe("dealAssigned", () => {
  it("tells the new owner who handed them the deal, and opens it", () => {
    expect(dealAssigned({ id: "d1", name: "Colocation, 2 racks", ownerId: "new" }, actor)).toEqual({
      userId: "new",
      kind: "DEAL_ASSIGNED",
      title: "Colocation, 2 racks was assigned to you",
      body: "Chanda Mwila made you the deal's owner.",
      href: "/pipeline?open=d1",
    });
  });
});

describe("contractSigned", () => {
  const contract = { id: "c1", title: "Kafue Mills MSA", accountName: "Kafue Mills" };

  it("tells the account owner and the sender, each once, and opens the contract", () => {
    const drafts = contractSigned(contract, { accountOwnerId: "owner", sentById: "legal" });
    expect(drafts.map((d) => d.userId)).toEqual(["owner", "legal"]);
    expect(drafts[0]).toEqual({
      userId: "owner",
      kind: "CONTRACT_SIGNED",
      title: "Kafue Mills MSA was signed",
      body: "Every signer has signed the contract for Kafue Mills. The signed PDF is ready.",
      href: "/contracts?open=c1",
    });
  });

  it("tells one person once when the account owner sent it", () => {
    const drafts = contractSigned(contract, { accountOwnerId: "owner", sentById: "owner" });
    expect(drafts.map((d) => d.userId)).toEqual(["owner"]);
  });

  it("skips a sender nobody recorded", () => {
    const drafts = contractSigned(contract, { accountOwnerId: "owner", sentById: null });
    expect(drafts.map((d) => d.userId)).toEqual(["owner"]);
  });
});

describe("a lead back from nurture (E14-08)", () => {
  const lead = {
    id: "l1",
    company: "Kafue Foods",
    ownerId: "owner",
    nurtureReason: "Budget in March",
  };

  it("says the lead wrote back, with the reason it was parked", () => {
    const n = leadBackFromNurture(lead, "reply");
    expect(n).toMatchObject({ userId: "owner", kind: "MESSAGE_RECEIVED", href: "/leads?open=l1" });
    expect(n.title).toBe("Kafue Foods wrote back");
    expect(n.body).toContain("You parked it because: Budget in March");
  });

  it("says its date has come, and leaves the reason out when there was none", () => {
    const n = leadBackFromNurture({ ...lead, nurtureReason: null }, "date");
    expect(n).toMatchObject({ kind: "TASK_ASSIGNED", title: "Time to revisit Kafue Foods" });
    expect(n.body).not.toContain("parked");
  });
});

describe("task notifications (E14-02)", () => {
  const base = {
    title: "Call Ruth",
    ownerId: "owner",
    dueAt: new Date("2026-12-04T08:00:00Z"),
    lead: null,
    opportunity: null,
    account: null,
  };

  it("lead to the record the task sits on", () => {
    expect(
      taskAssigned({ ...base, lead: { id: "l1", company: "Kafue Foods" } }, actor),
    ).toMatchObject({
      userId: "owner",
      kind: "TASK_ASSIGNED",
      title: "New task: Call Ruth",
      href: "/leads?open=l1",
    });
    expect(
      taskAssigned({ ...base, lead: { id: "l1", company: "Kafue Foods" } }, actor).body,
    ).toContain("Chanda Mwila gave you a task on Kafue Foods");
    expect(taskDue({ ...base, opportunity: { id: "d1", name: "Racks" } })).toMatchObject({
      kind: "TASK_DUE",
      title: "Due now: Call Ruth",
      href: "/pipeline?open=d1",
    });
    expect(taskDue({ ...base, account: { id: "a1", name: "Kafue" } }).href).toBe(
      "/accounts?open=a1",
    );
    expect(taskDue(base)).toMatchObject({ href: "/tasks" });
    expect(taskDue(base).body).toContain("Your task on a record was due");
  });
});
