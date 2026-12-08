import { describe, expect, it } from "vitest";
import { Serves } from "@prisma/client";

import { LOST_STAGE, WON_STAGE, stageSettingsSchema } from "@/modules/pipeline/types";

import {
  applyIntent,
  CHAT_MAX_STAGES,
  describeChange,
  draftIndustryView,
  draftStageConfig,
  initialChat,
  kindFrom,
  parseIntent,
  previewOf,
  productCodes,
  readChat,
  setupChecklist,
  spacedProbabilities,
  summaryLine,
  toOnboardingInput,
  websiteFrom,
  withUserMessage,
  type ChatState,
} from "./chat-service";
import { resolveVocabulary } from "@/modules/industry/service";
import type { IndustryView } from "@/modules/industry/types";

import { acceptSetupReply } from "./service";
import { onboardingSchema, type Setup } from "./types";

const ctx = { company: "Kafue Valley College", firstName: "Mutale" };

/** One turn as the action runs it: the message, the rules' reading, the reply. */
function turn(s: ChatState, text: string, siteProducts?: string[] | null): ChatState {
  return applyIntent(withUserMessage(s, text), parseIntent(text, s), { ...ctx, siteProducts });
}
function talk(...lines: string[]): ChatState {
  return lines.reduce<ChatState>((s, l) => turn(s, l), initialChat(ctx));
}
const lastB = (s: ChatState) => [...s.messages].reverse().find((m) => m.who === "b")!;

describe("kindFrom", () => {
  it("names the kind a description gives, and nothing when it gives none", () => {
    expect(kindFrom("We're a university offering degrees")).toBe("school");
    expect(kindFrom("a church in Kitwe")).toBe("church");
    expect(kindFrom("We sell IT services to mines")).toBe("b2b");
    expect(kindFrom("dental clinic")).toBe("clinic");
    expect(kindFrom("a charity for orphans")).toBe("ngo");
    expect(kindFrom("hello there")).toBeNull();
    expect(kindFrom("Something else")).toBe("custom");
  });
});

describe("websiteFrom", () => {
  it("reads an address and refuses words without one", () => {
    expect(websiteFrom("kafuevalley.ac.zm")).toBe("https://kafuevalley.ac.zm");
    expect(websiteFrom("it's https://www.example.org/about.")).toBe(
      "https://www.example.org/about",
    );
    expect(websiteFrom("yes we have one")).toBeNull();
    expect(websiteFrom("mail us at hello@example.org")).toBeNull();
  });
});

describe("the school path with pills only", () => {
  it("asks three things, then has everything to save", () => {
    let s = talk("We're a school or college");
    expect(s.pack).toBe("school");
    expect(s.step).toBe(1);
    expect(s.stages).toEqual(["Enquiry", "Campus tour", "Application", "Assessment", "Offer made"]);
    expect(lastB(s)).toMatchObject({ text: "Got it: **a school or college**." });
    expect(s.suggestions.some((x) => x.kind === "pick")).toBe(true);
    s = turn(s, s.suggestions.find((x) => x.kind === "pick")!.say);
    expect(s.step).toBe(2);
    expect(s.groups).toHaveLength(1);
    s = turn(s, "We don't have one");
    expect(s.step).toBe(3);
    expect(s.products.length).toBeGreaterThan(0);
    expect(summaryLine(s)).toMatch(/^Menu in your words, 6 stages, 1 \w+, 3 \w+\.$/);
    const input = toOnboardingInput(s)!;
    expect(onboardingSchema.safeParse(input).success).toBe(true);
  });
});

describe("changing the kind", () => {
  it("asks for the kind when the first answer is unclear, then again", () => {
    let s = talk("hello");
    expect(s.pending).toBe("kind");
    expect(s.step).toBe(0);
    s = turn(s, "not sure");
    expect(lastB(s).text).toMatch(/still can't tell/);
    s = turn(s, "a church");
    expect(s.pack).toBe("church");
  });

  it("does not read a kind out of a stage change before the kind is known", () => {
    const s = talk("hello", "rename Consultation booked to First appointment");
    expect(s.pack).toBeNull();
    expect(s.pending).toBe("kind");
    expect(kindFrom("we help mothers with maternity care")).toBe("clinic");
  });

  it("takes an address typed while asking who you serve as the website", () => {
    const s = turn(talk("We're a clinic"), "https://mansaclinic.co.zm", ["Antenatal care"]);
    expect(s.site).toBe("https://mansaclinic.co.zm");
    expect(s.groups).toEqual([]);
    expect(s.products).toEqual(["Antenatal care"]);
  });

  it("asks to keep or replace the old groups, and does either", () => {
    const s = talk("We're a church in Ndola", "Youth, Choir");
    const switched = turn(s, "actually we're a business");
    expect(switched.pack).toBe("b2b");
    expect(switched.pending).toBe("group");
    expect(switched.suggestions.map((x) => x.say)).toEqual([
      "Keep them",
      "Use the new suggestions",
    ]);
    expect(turn(switched, "Keep them").groups).toEqual(["Youth", "Choir"]);
    expect(turn(switched, "Use the new suggestions").groups).toEqual(["Banking", "Mining"]);
  });

  it("does not call the groups and the offer by the same word", () => {
    const p = previewOf(turn(turn(talk("We're a clinic"), "Dental"), "no website"));
    expect(p.sectorMany).not.toBe(p.productMany);
  });

  it("hides features the kind does not use and renames the menu", () => {
    const p = previewOf(talk("We're a church"));
    expect(p.nav.find((n) => n.href === "/contracts")!.now).toBeNull();
    expect(p.dealMany).not.toBe("Opportunities");
  });
});

describe("stages", () => {
  const school = () => talk("We're a school");

  it("renames a stage, the won stage and a menu word in one line each", () => {
    let s = turn(school(), "rename Campus tour to Open day");
    expect(s.stages[1]).toBe("Open day");
    expect(lastB(s).text).toBe("Renamed Campus tour to **Open day**.");
    s = turn(s, "rename Enrolled to Joined");
    expect(s.won).toBe("Joined");
    const menu = previewOf(s).nav.find((n) => n.href === "/leads")!.now!;
    s = turn(s, `rename ${menu} to Prospects`);
    expect(previewOf(s).nav.find((n) => n.href === "/leads")!.now).toBe("Prospects");
  });

  it("renames what the offer and the groups are called", () => {
    const s = turn(
      turn(talk("We sell software"), "rename Products to Solutions"),
      "rename Sectors to Industries",
    );
    expect(previewOf(s).productMany).toBe("Solutions");
    expect(previewOf(s).sectorMany).toBe("Industries");
    expect(
      toOnboardingInput(turn(turn(s, "Mining"), "no website"))!.profile!.vocabulary.nouns!.product,
    ).toEqual({ one: "Solution", many: "Solutions" });
  });

  it("asks which stage when a name does not exist", () => {
    const s = turn(school(), "rename Interview to Chat");
    expect(s.pending).toBe("rename");
    expect(lastB(s).text).toMatch(/couldn't find "Interview"/);
    expect(turn(s, "Assessment to Chat").stages).toContain("Chat");
  });

  it("a waiting question does not trap a new command", () => {
    const waiting = turn(school(), "rename Interview to Chat");
    expect(waiting.pending).toBe("rename");
    const s = turn(waiting, "add a stage called Demo");
    expect(s.stages).toContain("Demo");
    expect(s.pending).toBeNull();
  });

  it("refuses a name already used", () => {
    const s = turn(school(), "rename Enquiry to Application");
    expect(s.stages[0]).toBe("Enquiry");
    expect(lastB(s).text).toMatch(/already have a stage/);
  });

  it("adds after or before a stage, up to 8", () => {
    let s = turn(school(), "add a stage called Interview after Application");
    expect(s.stages.indexOf("Interview")).toBe(s.stages.indexOf("Application") + 1);
    s = turn(s, "add stage Visit before Enquiry");
    expect(s.stages[0]).toBe("Visit");
    s = turn(s, "add a stage called Eight");
    expect(s.stages).toHaveLength(CHAT_MAX_STAGES);
    const full = turn(s, "add a stage called Nine");
    expect(full.stages).toHaveLength(CHAT_MAX_STAGES);
    expect(lastB(full).text).toMatch(/most a board can hold/);
  });

  it("asks where when the place does not exist", () => {
    const s = turn(school(), "add a stage called Interview after Nowhere");
    expect(s.pending).toBe("add");
    expect(s.stages).not.toContain("Interview");
  });

  it("removes down to 2 and no further", () => {
    let s = talk("We're a church");
    s = turn(s, "remove First visit");
    s = turn(s, "remove Welcome call");
    expect(s.stages).toHaveLength(2);
    s = turn(s, "remove Small group");
    expect(s.stages).toHaveLength(2);
    expect(lastB(s).text).toMatch(/at least 2/);
  });

  it("asks which one when the name to remove does not exist", () => {
    const s = turn(school(), "remove Nothing");
    expect(s.pending).toBe("remove");
    expect(turn(s, "Assessment").stages).not.toContain("Assessment");
  });

  it("saves stages the stage settings accept", () => {
    const s = turn(turn(school(), "add a stage called Interview"), "No website");
    const input = toOnboardingInput(s)!;
    expect(stageSettingsSchema.safeParse(input.stages).success).toBe(true);
    expect(input.stages.at(-2)).toMatchObject({ stage: WON_STAGE, probability: 1 });
    expect(input.stages.at(-1)).toMatchObject({ stage: LOST_STAGE, probability: 0 });
  });
});

describe("website", () => {
  const atSite = () => talk("We're a school", "Primary, Secondary");

  it("asks again for something that is not an address", () => {
    const s = turn(atSite(), "yes we do");
    expect(s.step).toBe(2);
    expect(lastB(s).text).toMatch(/Is that your website/);
  });

  it("uses what the site offered, or typical ones when it could not be read", () => {
    const read = turn(atSite(), "kafuevalley.ac.zm", ["BSc Nursing", "Diploma in Education"]);
    expect(read.products).toEqual(["BSc Nursing", "Diploma in Education"]);
    expect(lastB(read).text).toMatch(/^I read kafuevalley\.ac\.zm/);
    const unread = turn(atSite(), "kafuevalley.ac.zm", null);
    expect(unread.products.length).toBeGreaterThan(0);
    expect(lastB(unread).text).toMatch(/couldn't find your/);
  });
});

describe("undo and start over", () => {
  it("undoes step by step, then has nothing left", () => {
    let s = talk("We're a school", "rename Enquiry to Hello", "remove Assessment");
    s = turn(s, "undo");
    expect(s.stages).toContain("Assessment");
    s = turn(s, "undo");
    expect(s.stages[0]).toBe("Enquiry");
    // Back to the opening question: the kind is undone too.
    s = turn(s, "undo");
    expect(s.pack).toBeNull();
    expect(s.step).toBe(0);
    expect(lastB(s).text).toBe(`Undone. What does ${ctx.company} do, and who does it serve?`);
    s = turn(s, "undo");
    expect(lastB(s).text).toMatch(/nothing to undo/);
  });

  it("undoes the very first answer, back to the opening question", () => {
    let s = talk("We're a church");
    expect(s.pack).toBe("church");
    s = turn(s, "undo");
    expect(s.pack).toBeNull();
    expect(s.step).toBe(0);
    expect(s.stages).toEqual([]);
    expect(s.suggestions).toEqual(initialChat(ctx).suggestions);
    // And the kind can be chosen again.
    s = turn(s, "We're a school");
    expect(s.pack).toBe("school");
  });

  it("starts over", () => {
    const s = turn(talk("We're a school", "Primary"), "start over");
    expect(s.pack).toBeNull();
    expect(s.step).toBe(0);
    expect(s.history).toEqual([]);
  });
});

describe("saving and reading back", () => {
  it("reads back a saved conversation and refuses junk", () => {
    const s = talk("We're a clinic", "Dental");
    expect(readChat(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(readChat({ v: 99 })).toBeNull();
    expect(readChat(null)).toBeNull();
  });

  it("keeps very long input short and markup out of names", () => {
    const s = turn(talk("We're a school"), `rename Enquiry to **${"x".repeat(300)}**`);
    expect(s.stages[0]!.length).toBeLessThanOrEqual(40);
    expect(s.stages[0]).not.toContain("*");
  });
});

describe("the summary line", () => {
  it("never words a zero count", () => {
    let s = talk("We're a school");
    s = { ...s, groupsShown: true, groups: [], productsShown: true, products: [] };
    expect(summaryLine(s)).not.toMatch(/\b0 /);
    expect(summaryLine(s)).toMatch(/^(Menu in your words, )?6 stages\.$/);
  });
});

describe("helpers", () => {
  it("spaces probabilities strictly between 0 and 1, rising", () => {
    expect(spacedProbabilities(3)).toEqual([0.25, 0.5, 0.75]);
  });
  it("gives each product a different short code", () => {
    const codes = productCodes(["Short courses", "Short cycles", "Diplomas"]);
    expect(new Set(codes).size).toBe(3);
    codes.forEach((c) => expect(c).toMatch(/^[A-Z0-9]{1,12}$/));
  });
  it("makes readable codes: initials of several words, else the first word up to six letters", () => {
    expect(productCodes(["Consulting"])).toEqual(["CONSUL"]);
    expect(productCodes(["Short courses"])).toEqual(["SC"]);
    expect(productCodes(["Bachelor of Business Administration"])).toEqual(["BBA"]);
    expect(productCodes(["IT"])).toEqual(["IT"]);
    expect(productCodes(["Grade 12 tuition"])).toEqual(["G1T"]);
    expect(productCodes(["!!!"])).toEqual(["ITEM"]);
  });
  it("tells taken codes apart with a number", () => {
    expect(productCodes(["Short courses", "Short cycles", "Consulting", "Consultancy"])).toEqual([
      "SC",
      "SC2",
      "CONSUL",
      "CONSUL2",
    ]);
  });
});

describe("choosing several groups at once", () => {
  it("offers the groups as pills to pick together, and keeps every one picked", () => {
    let s = talk("We're a church");
    expect(s.step).toBe(1);
    const picks = s.suggestions.filter((x) => x.kind === "pick").map((x) => x.say);
    expect(picks).toEqual(expect.arrayContaining(["Families", "Youth"]));
    // What the chat sends when two pills are picked.
    s = turn(s, "Families, Youth");
    expect(s.groups).toEqual(["Families", "Youth"]);
    expect(s.step).toBe(2);
  });
});

// ---------------------------------------------------------------- Brutus's drafts

/** A setup as Brutus sends it, through the same check its real reply goes through. */
function drafted(change: Record<string, unknown> = {}): Setup {
  const checked = acceptSetupReply(
    JSON.stringify({
      stages: [
        { name: "Application", probability: 20 },
        { name: "Interview", probability: 50 },
        { name: "Offer", probability: 80 },
      ],
      won: "Registered",
      lost: "Withdrew",
      sectors: ["Undergraduate", "Postgraduate"],
      products: [
        { code: "BSCN", name: "BSc Nursing", category: "Degree", pricePerYear: 30000 },
        { code: "DIPA", name: "Diploma in Agriculture", category: "Diploma", pricePerYear: 18000 },
      ],
      kpis: ["stage:Interview", "newLeads", "group:Postgraduate", "offer:BSCN"],
      customFields: [{ entity: "CONTACT", label: "Student number", type: "TEXT" }],
      profile: {
        serves: "PEOPLE",
        goalUnit: { one: "Enrolment", many: "Enrolments" },
        kind: "University",
        base: "school",
        nouns: {
          account: { one: "Student", many: "Students" },
          lead: { one: "Applicant", many: "Applicants" },
        },
        off: ["quotes"],
      },
      ...change,
    }),
    "ZMW",
    "a university",
  );
  if (!checked.ok) throw new Error(checked.reason);
  return JSON.parse(checked.text) as Setup;
}
const apply = (s: ChatState, text: string, intent: Parameters<typeof applyIntent>[1]) =>
  applyIntent(withUserMessage(s, text), intent, ctx);
const draftedChat = () =>
  apply(initialChat(ctx), "We are a university", { type: "draft", setup: drafted() });

describe("a workspace Brutus drafted", () => {
  it("takes its words, stages, groups and offerings, and asks for the website next", () => {
    const s = draftedChat();
    expect(s.step).toBe(2);
    expect(s.pack).toBe("school");
    expect(s.stages).toEqual(["Application", "Interview", "Offer"]);
    expect(s.won).toBe("Registered");
    expect(s.groups).toEqual(["Undergraduate", "Postgraduate"]);
    expect(s.products).toEqual(["BSc Nursing", "Diploma in Agriculture"]);
    const p = previewOf(s);
    // The school template says Families and Enquiries; this university does not.
    expect(p.nav.map((n) => n.now)).toEqual(expect.arrayContaining(["Students", "Applicants"]));
    expect(p.nav.map((n) => n.now)).not.toContain("Families");
    expect(lastB(s).text).toContain("**a university**");
    expect(lastB(s).text).toContain("**Students**");
    expect(lastB(s)).toMatchObject({ ask: expect.stringContaining("website") });
  });

  it("previews the dashboard figures built from its own stage, group and offering", () => {
    expect(previewOf(draftedChat()).kpis).toEqual([
      "Admissions at Interview",
      "New applicants",
      "Students in Postgraduate",
      "Open admissions for BSc Nursing",
    ]);
  });

  it("saves the draft's detail by name: chances, prices, features, fields and figures", () => {
    const input = toOnboardingInput(draftedChat())!;
    expect(onboardingSchema.safeParse(input).success).toBe(true);
    expect(input.stages.map((r) => r.probability)).toEqual([0.2, 0.5, 0.8, 1, 0]);
    expect(input.products[0]).toMatchObject({
      code: "BSCN",
      category: "Degree",
      listPrice: 3000000,
    });
    expect(input.profile).toMatchObject({ serves: "PEOPLE", disabledFeatures: ["quotes"] });
    expect(input.profile?.goalUnit).toEqual({ one: "Enrolment", many: "Enrolments" });
    expect(input.customFields?.[0]).toMatchObject({ label: "Student number" });
    expect(input.figures).toEqual([
      "stage:Interview",
      "newLeads",
      "group:Postgraduate",
      "offer:BSCN",
    ]);
  });

  it("keeps a figure pointing at a stage the admin renames, and drops one whose stage goes", () => {
    let s = turn(draftedChat(), "rename Interview to Selection day");
    expect(toOnboardingInput(s)!.figures).toContain("stage:Selection day");
    expect(toOnboardingInput(s)!.stages[1]).toMatchObject({
      name: "Selection day",
      probability: 0.5,
    });
    s = turn(s, "remove Selection day");
    expect(toOnboardingInput(s)!.figures).toEqual(["newLeads", "group:Postgraduate", "offer:BSCN"]);
  });

  it("gives a stage the admin adds a chance of its own, without failing the setup", () => {
    const s = turn(draftedChat(), "add a stage called Open day after Application");
    const input = toOnboardingInput(s)!;
    expect(onboardingSchema.safeParse(input).success).toBe(true);
    expect(input.stages.map((r) => r.name).slice(0, 4)).toEqual([
      "Application",
      "Open day",
      "Interview",
      "Offer",
    ]);
  });

  it("applies a change Brutus made, says exactly what changed, and can undo it", () => {
    const before = draftedChat();
    const revised = drafted({
      sectors: ["Undergraduate", "Postgraduate", "Evening students"],
      profile: {
        serves: "PEOPLE",
        kind: "University",
        base: "school",
        nouns: {
          account: { one: "Learner", many: "Learners" },
          lead: { one: "Applicant", many: "Applicants" },
        },
        off: ["quotes"],
      },
    });
    const s = apply(before, "call students learners, and we also teach evening students", {
      type: "revise",
      setup: revised,
      say: "Brutus's own words are not used when something changed.",
    });
    expect(s.groups).toContain("Evening students");
    expect(lastB(s).text).toContain("Students is now **Learners**");
    expect(lastB(s).text).toContain("Added **Evening students**");
    expect(lastB(s).text).not.toContain("own words");
    // The same figures under a new word are not announced as a new dashboard.
    expect(lastB(s).text).not.toContain("Your dashboard will show");
    expect(s.step).toBe(2);
    const undone = turn(s, "undo");
    expect(undone.groups).toEqual(before.groups);
    expect(previewOf(undone).nav.map((n) => n.now)).toContain("Students");
  });

  it("says Brutus's sentence, and makes no undo point, when nothing changed", () => {
    const before = draftedChat();
    const s = apply(before, "what is a stage?", {
      type: "revise",
      setup: drafted(),
      say: "A stage is one step people move through on the way to enrolling.",
    });
    expect(lastB(s).text).toBe("A stage is one step people move through on the way to enrolling.");
    expect(s.history).toHaveLength(before.history.length);
  });

  it("finishes the questions when the website has been read", () => {
    const s = apply(draftedChat(), "kabweuni.example", {
      type: "revise",
      site: "https://kabweuni.example",
      setup: drafted({
        products: [
          { code: "BSCN", name: "BSc Nursing", category: "Degree", pricePerYear: 30000 },
          { code: "BEDP", name: "BEd Primary", category: "Degree", pricePerYear: 28000 },
        ],
      }),
    });
    expect(s.step).toBe(3);
    expect(s.site).toBe("https://kabweuni.example");
    expect(lastB(s).text).toMatch(/^I read kabweuni\.example\. /);
    expect(lastB(s).text).toContain("Added **BEd Primary**");
    expect(lastB(s).text).toContain("Removed **Diploma in Agriculture**");
  });

  it("keeps what it drafted when there is no website", () => {
    const s = turn(draftedChat(), "We don't have one");
    expect(s.step).toBe(3);
    expect(s.products).toEqual(["BSc Nursing", "Diploma in Agriculture"]);
    expect(lastB(s).text).toBe("No problem. Everything is set from what you told me.");
  });

  it("survives a reload: the saved conversation reads back with the draft", () => {
    const s = draftedChat();
    const back = readChat(JSON.parse(JSON.stringify(s)));
    expect(back?.ai?.profile?.vocabulary.kind).toBe("University");
    expect(previewOf(back!).kpis).toEqual(previewOf(s).kpis);
  });

  it("reads a conversation saved before drafts existed", () => {
    const old: Record<string, unknown> = { ...talk("We're a church") };
    delete old.ai;
    expect(readChat(JSON.parse(JSON.stringify(old)))?.ai).toBeNull();
  });
});

describe("describeChange", () => {
  it("finds nothing between a state and itself", () => {
    const s = draftedChat();
    expect(describeChange(s, s)).toEqual([]);
  });

  it("names a renamed stage, a removed group and a new dashboard", () => {
    const a = draftedChat();
    const b = apply(a, "x", {
      type: "revise",
      setup: drafted({
        stages: [
          { name: "Application", probability: 20 },
          { name: "Assessment", probability: 50 },
          { name: "Offer", probability: 80 },
        ],
        sectors: ["Undergraduate"],
        kpis: ["stage:Assessment", "newLeads"],
      }),
    });
    const text = describeChange(a, b).join(" ");
    expect(text).toContain("Stage Interview is now **Assessment**");
    expect(text).toContain("Removed **Postgraduate**");
    expect(text).toContain("Your dashboard will show Admissions at Assessment and New applicants");
  });
});

describe("figures without Brutus", () => {
  it("come from the organisation's own journey when it is not a sales team", () => {
    const s = talk("We're a church", "Families", "We don't have one");
    const figures = toOnboardingInput(s)!.figures!;
    expect(figures[0]).toBe("newLeads");
    expect(figures.filter((f) => f.startsWith("stage:"))).toHaveLength(2);
    expect(figures.every((f) => !f.startsWith("stage:") || s.stages.includes(f.slice(6)))).toBe(
      true,
    );
  });

  it("leave a business on the sales strip", () => {
    const s = talk("We're a business", "Mining", "We don't have one");
    expect(toOnboardingInput(s)!.figures).toBeUndefined();
  });
});

describe("setupChecklist (the dock's checklist, D2)", () => {
  const state = (s: ChatState) => setupChecklist(JSON.parse(JSON.stringify(s)));

  it("is a setup not started when there is no saved draft", () => {
    const c = setupChecklist(null);
    expect(c).toMatchObject({ done: 0, total: 3 });
    expect(c.steps.map((x) => x.label)).toEqual(["About you", "Who you serve", "What you offer"]);
    expect(c.steps.map((x) => x.current)).toEqual([true, false, false]);
    expect(c.steps.every((x) => !x.done && x.detail === null)).toBe(true);
  });

  it("treats an unreadable draft as not started", () => {
    expect(setupChecklist({ v: 99, junk: true })).toMatchObject({ done: 0 });
  });

  it("ticks each step as the saved chat answers it, and says what was chosen", () => {
    let s = talk("We're a school or college");
    let c = state(s);
    expect(c.done).toBe(1);
    expect(c.steps[0]).toMatchObject({ done: true, current: false });
    expect(c.steps[0]!.detail).toBe("school or college, 6 stages");
    expect(c.steps[1]).toMatchObject({ done: false, current: true, detail: null });

    s = turn(s, "Skip");
    c = state(s);
    expect(c.done).toBe(2);
    expect(c.steps[1]!.detail).toBe("No sections");
    expect(c.steps[2]!.current).toBe(true);

    s = turn(s, "We don't have one");
    c = state(s);
    expect(c.done).toBe(3);
    expect(c.steps.some((x) => x.current)).toBe(false);
    expect(c.steps[2]!.detail).toMatch(/^3 /);
  });
});

describe("an unfinished workspace", () => {
  const b2b: IndustryView = {
    pack: "b2b",
    serves: Serves.ORGANISATIONS,
    vocabulary: resolveVocabulary("b2b"),
    disabledFeatures: [],
  };

  it("keeps the saved words until a kind is chosen", () => {
    expect(draftIndustryView(initialChat(ctx), b2b)).toBe(b2b);
    expect(draftIndustryView(null, b2b)).toBe(b2b);
    expect(draftStageConfig(initialChat(ctx))).toBeNull();
  });

  it("uses the chosen kind's words and stages, won and lost last", () => {
    const s = talk("We're a school");
    const view = draftIndustryView(s, b2b);
    expect(view.pack).toBe("school");
    expect(view.disabledFeatures).toEqual([]);
    const stages = draftStageConfig(s)!;
    expect(stages.map((x) => x.name)).toEqual([...s.stages, s.won, s.lost]);
    expect(stages.at(-2)!.stage).toBe(WON_STAGE);
    expect(stages.at(-1)!.stage).toBe(LOST_STAGE);
    expect(new Set(stages.map((x) => x.stage)).size).toBe(stages.length);
  });
});
