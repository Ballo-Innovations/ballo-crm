import { describe, expect, it } from "vitest";

import {
  followUpChannel,
  followUpFields,
  followUpGoal,
  followUpName,
  reachableIds,
} from "./follow-up";

const people = [
  { id: "a", email: "a@kalulu.zm", phone: null },
  { id: "b", email: null, phone: "+260 97 000 0001" },
  { id: "c", email: "c@mosi.zm", phone: "+260 96 000 0002" },
  { id: "d", email: null, phone: null },
];

describe("followUpChannel", () => {
  it("picks email when as many or more people left an email", () => {
    expect(followUpChannel(people)).toBe("email");
  });
  it("picks SMS when more people left only a phone number", () => {
    expect(
      followUpChannel([
        { id: "x", email: null, phone: "+260 97 1" },
        { id: "y", email: null, phone: "+260 97 2" },
        { id: "z", email: "z@a.zm", phone: null },
      ]),
    ).toBe("sms");
  });
  it("is null when nobody left a way to reach them", () => {
    expect(followUpChannel([{ id: "d", email: null, phone: null }])).toBeNull();
    expect(followUpChannel([])).toBeNull();
  });
});

describe("reachableIds", () => {
  it("keeps only the people the channel can reach", () => {
    expect(reachableIds(people, "email")).toEqual(["a", "c"]);
    expect(reachableIds(people, "sms")).toEqual(["b", "c"]);
  });
});

describe("followUpGoal", () => {
  it("names the form and what it was for, within the draft limit", () => {
    const goal = followUpGoal("Infracom Expo 2026 stand", "Tell us what you need for your sites.");
    expect(goal).toContain("Infracom Expo 2026 stand");
    expect(goal).toContain("Tell us what you need for your sites.");
    expect(goal.length).toBeLessThanOrEqual(300);
  });
  it("asks for only the fields a form's people have", () => {
    const goal = followUpGoal("Website enquiry", null);
    expect(goal).toContain("{{contact_first_name}}");
    expect(goal).not.toContain("{{company}}");
    expect(goal).toContain("no other fields");
    expect(followUpGoal("x".repeat(120), "y".repeat(600))).toContain("no other fields");
    expect(
      followUpGoal("Website enquiry", null, ["contact_first_name", "company", "sender_name"]),
    ).toContain("{{company}}");
  });
  it("works without an introduction and never runs past 300 characters", () => {
    expect(followUpGoal("Website enquiry", null)).toContain("Website enquiry");
    expect(followUpGoal("x".repeat(120), "y".repeat(600)).length).toBeLessThanOrEqual(300);
  });
});

describe("followUpFields", () => {
  const lead = (name: string, company: string) => ({ name, company });
  it("allows the company only when everyone being followed up gave one", () => {
    expect(followUpFields([lead("Ada Banda", "Kalulu"), lead("Bo", "Mosi")])).toContain("company");
    expect(followUpFields([lead("Ada Banda", "Kalulu"), lead("Bo", "  ")])).not.toContain(
      "company",
    );
    expect(followUpFields([])).not.toContain("company");
  });
  it("always allows the first name, the sender and the meeting link", () => {
    expect(followUpFields([lead("Ada", "")])).toEqual([
      "contact_first_name",
      "sender_name",
      "meeting_link",
    ]);
  });
  it("leaves the first name out when someone has none", () => {
    expect(followUpFields([lead("", "Kalulu")])).not.toContain("contact_first_name");
  });
});

describe("followUpName", () => {
  it("names the campaign after the form", () => {
    expect(followUpName("Website enquiry")).toBe("Follow-up: Website enquiry");
    expect(followUpName("z".repeat(200)).length).toBeLessThanOrEqual(120);
  });
});
