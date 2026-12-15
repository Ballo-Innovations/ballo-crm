import { describe, expect, it } from "vitest";

import {
  branchHolds,
  branchOutcome,
  buildJourneyPrompt,
  describeJourney,
  exitReason,
  journeyProblem,
  parseJourneyDraft,
  triggerMatches,
  type DraftContext,
  type Facts,
} from "./service";

// E21-14: when a person leaves a journey, where a branch sends them, which events put someone
// on a journey, what makes a journey invalid, and Brutus's draft being checked, not trusted.
const facts = (over: Partial<Facts> = {}): Facts => ({
  replied: false,
  leadStatus: null,
  dealStage: null,
  optedOut: false,
  ...over,
});
const journey = { stopOnReply: true, stopOnStage: false };

describe("leaving a journey", () => {
  it("stays when nothing has happened", () => {
    expect(exitReason(journey, { stageAtEntry: "NEW" }, facts({ leadStatus: "NEW" }))).toBeNull();
  });

  it("leaves on a reply when the journey ends on replies", () => {
    expect(exitReason(journey, { stageAtEntry: null }, facts({ replied: true }))).toBe("Replied");
  });

  it("stays after a reply when the journey goes on, so a branch can test it", () => {
    expect(
      exitReason(
        { ...journey, stopOnReply: false },
        { stageAtEntry: null },
        facts({ replied: true }),
      ),
    ).toBeNull();
  });

  it("leaves on a stage change only when the journey says so", () => {
    const moved = facts({ leadStatus: "QUALIFIED" });
    expect(exitReason(journey, { stageAtEntry: "NEW" }, moved)).toBeNull();
    expect(exitReason({ ...journey, stopOnStage: true }, { stageAtEntry: "NEW" }, moved)).toBe(
      "Stage changed",
    );
    // A deal's stage counts the same way for a contact.
    expect(
      exitReason(
        { ...journey, stopOnStage: true },
        { stageAtEntry: "QUALIFY" },
        facts({ dealStage: "NEGOTIATE" }),
      ),
    ).toBe("Stage changed");
  });

  it("does not call it a change when no stage was recorded or none is known", () => {
    const strict = { ...journey, stopOnStage: true };
    expect(exitReason(strict, { stageAtEntry: null }, facts({ leadStatus: "NEW" }))).toBeNull();
    expect(exitReason(strict, { stageAtEntry: "NEW" }, facts())).toBeNull();
  });

  it("always leaves on an opt-out, before anything else", () => {
    expect(
      exitReason(
        { stopOnReply: false, stopOnStage: false },
        { stageAtEntry: null },
        facts({ optedOut: true, replied: true }),
      ),
    ).toBe("Opted out");
  });
});

describe("branches", () => {
  const orders = [0, 1, 2, 3];
  const step = (over: Partial<Parameters<typeof branchOutcome>[0]> = {}) => ({
    order: 1,
    branchOn: "REPLIED",
    branchValue: null,
    branchToOrder: 3,
    ...over,
  });

  it("tests a reply, a lead status and a deal stage", () => {
    expect(branchHolds(step(), facts({ replied: true }))).toBe(true);
    expect(branchHolds(step(), facts())).toBe(false);
    const status = step({ branchOn: "LEAD_STATUS", branchValue: "QUALIFIED" });
    expect(branchHolds(status, facts({ leadStatus: "QUALIFIED" }))).toBe(true);
    expect(branchHolds(status, facts({ leadStatus: "NEW" }))).toBe(false);
    const stage = step({ branchOn: "DEAL_STAGE", branchValue: "NEGOTIATE" });
    expect(branchHolds(stage, facts({ dealStage: "NEGOTIATE" }))).toBe(true);
    expect(branchHolds(stage, facts())).toBe(false);
  });

  it("never holds for a test it does not know", () => {
    expect(branchHolds(step({ branchOn: "MOON_PHASE" }), facts({ replied: true }))).toBe(false);
  });

  it("jumps to its target when the test holds, and carries on when it does not", () => {
    expect(branchOutcome(step(), orders, facts({ replied: true }))).toEqual({
      holds: true,
      next: 3,
    });
    expect(branchOutcome(step(), orders, facts())).toEqual({ holds: false, next: 2 });
  });

  it("ends the journey when the test holds and there is no target", () => {
    expect(branchOutcome(step({ branchToOrder: null }), orders, facts({ replied: true }))).toEqual({
      holds: true,
      next: null,
    });
  });

  it("cannot loop: a target that is behind, itself or missing ends the journey", () => {
    const yes = facts({ replied: true });
    expect(branchOutcome(step({ branchToOrder: 0 }), orders, yes).next).toBeNull();
    expect(branchOutcome(step({ branchToOrder: 1 }), orders, yes).next).toBeNull();
    expect(branchOutcome(step({ branchToOrder: 9 }), orders, yes).next).toBeNull();
  });

  it("is done after a last-step branch that does not hold", () => {
    expect(branchOutcome(step({ order: 3, branchToOrder: null }), orders, facts())).toEqual({
      holds: false,
      next: null,
    });
  });
});

describe("triggers", () => {
  const j = (trigger: string, triggerValue: string | null = null, active = true) => ({
    active,
    trigger,
    triggerValue,
  });

  it("a new lead enters a journey that starts on new leads", () => {
    expect(triggerMatches(j("LEAD_CREATED"), { kind: "LEAD_CREATED" })).toBe(true);
    expect(triggerMatches(j("MANUAL"), { kind: "LEAD_CREATED" })).toBe(false);
  });

  it("a status or stage must be the one the journey names", () => {
    expect(
      triggerMatches(j("LEAD_STATUS", "QUALIFIED"), { kind: "LEAD_STATUS", status: "QUALIFIED" }),
    ).toBe(true);
    expect(
      triggerMatches(j("LEAD_STATUS", "QUALIFIED"), { kind: "LEAD_STATUS", status: "CONTACTED" }),
    ).toBe(false);
    expect(
      triggerMatches(j("DEAL_STAGE", "NEGOTIATE"), { kind: "DEAL_STAGE", stage: "NEGOTIATE" }),
    ).toBe(true);
    expect(
      triggerMatches(j("DEAL_STAGE", "NEGOTIATE"), { kind: "DEAL_STAGE", stage: "QUALIFY" }),
    ).toBe(false);
  });

  it("a switched-off journey takes nobody", () => {
    expect(triggerMatches(j("LEAD_CREATED", null, false), { kind: "LEAD_CREATED" })).toBe(false);
  });
});

describe("checking a journey", () => {
  const send = { action: "SEND_TEMPLATE" };
  const ok = { trigger: "MANUAL", triggerValue: null, steps: [send] };

  it("accepts a plain sequence", () => {
    expect(journeyProblem(ok)).toBeNull();
  });

  it("needs a status or stage for the triggers that name one", () => {
    expect(journeyProblem({ ...ok, trigger: "LEAD_STATUS" })).toMatch(/lead status/);
    expect(journeyProblem({ ...ok, trigger: "DEAL_STAGE" })).toMatch(/deal stage/);
    expect(journeyProblem({ ...ok, trigger: "DEAL_STAGE", triggerValue: "QUALIFY" })).toBeNull();
    expect(journeyProblem({ ...ok, trigger: "WHENEVER" })).toMatch(/how people enter/);
  });

  it("refuses a journey of branches only", () => {
    expect(
      journeyProblem({ ...ok, steps: [{ action: "BRANCH", branchOn: "REPLIED", branchTo: null }] }),
    ).toMatch(/does nothing/);
  });

  it("a branch names a test, a value where needed, and a later step", () => {
    const b = (over: object) => ({
      ...ok,
      steps: [send, { action: "BRANCH", branchOn: "REPLIED", branchTo: null, ...over }, send],
    });
    expect(journeyProblem(b({}))).toBeNull();
    expect(journeyProblem(b({ branchTo: 2 }))).toBeNull();
    expect(journeyProblem(b({ branchOn: "SOMETHING" }))).toBe(
      "Step 2: choose what the branch tests.",
    );
    expect(journeyProblem(b({ branchOn: "LEAD_STATUS" }))).toBe(
      "Step 2: choose the status to test.",
    );
    expect(journeyProblem(b({ branchOn: "DEAL_STAGE" }))).toBe("Step 2: choose the stage to test.");
    expect(journeyProblem(b({ branchTo: 1 }))).toBe(
      "Step 2: a branch can only jump to a later step.",
    );
    expect(journeyProblem(b({ branchTo: 0 }))).toBe(
      "Step 2: a branch can only jump to a later step.",
    );
    expect(journeyProblem(b({ branchTo: 3 }))).toBe(
      "Step 2: a branch can only jump to a later step.",
    );
  });
});

describe("reading a journey back", () => {
  it("says who enters, each step, and when people leave", () => {
    const lines = describeJourney(
      {
        trigger: "LEAD_CREATED",
        triggerValue: null,
        stopOnReply: false,
        stopOnStage: true,
        steps: [
          { waitDays: 0, action: "SEND_TEMPLATE", templateName: "Welcome SMS" },
          { waitDays: 3, action: "BRANCH", branchOn: "REPLIED", branchTo: null },
          { waitDays: 1, action: "CREATE_TASK", taskTitle: "Call them" },
        ],
      },
      (k) => k,
    );
    expect(lines).toEqual([
      "A lead enters when it arrives",
      "1. Straight away: send Welcome SMS",
      "2. After 3 working days: if they have replied, end the journey; otherwise carry on",
      '3. After 1 working day: create a task, "Call them"',
      "People leave when they opt out or their status or stage changes",
    ]);
  });

  it("names stages through the organisation's own names", () => {
    const lines = describeJourney(
      {
        trigger: "DEAL_STAGE",
        triggerValue: "NEGOTIATE",
        stopOnReply: true,
        stopOnStage: false,
        steps: [
          {
            waitDays: 2,
            action: "BRANCH",
            branchOn: "DEAL_STAGE",
            branchValue: "CLOSED_WON",
            branchTo: 1,
          },
          { waitDays: 0, action: "CREATE_TASK", taskTitle: null },
        ],
      },
      (k) => ({ NEGOTIATE: "Negotiation", CLOSED_WON: "Won" })[k] ?? k,
    );
    expect(lines[0]).toBe("A deal's contact enters when the deal reaches Negotiation");
    expect(lines[1]).toBe(
      "1. After 2 working days: if the deal's stage is Won, go to step 2; otherwise carry on",
    );
    expect(lines.at(-1)).toBe("People leave when they reply or they opt out");
  });
});

describe("Brutus's draft", () => {
  const ctx: DraftContext = {
    templates: [{ id: "t1", name: "Welcome SMS", channel: "SMS" }],
    stages: [
      { key: "QUALIFY", name: "Qualify" },
      { key: "NEGOTIATE", name: "Negotiate" },
    ],
  };
  const reply = (journey: unknown) => JSON.stringify({ journey });
  const good = {
    name: "Welcome new leads",
    description: "Text, then call if quiet",
    trigger: "LEAD_CREATED",
    stopOnReply: false,
    steps: [
      { waitDays: 0, action: "SEND_TEMPLATE", templateId: "t1" },
      { waitDays: 3, action: "BRANCH", branchOn: "REPLIED", branchTo: null },
      { waitDays: 0, action: "CREATE_TASK", taskTitle: "Call them", taskKind: "call" },
    ],
  };

  it("asks with the organisation's own templates and stages, and for JSON only", () => {
    const prompt = buildJourneyPrompt("Welcome new leads", ctx);
    expect(prompt).toContain('Sentence: "Welcome new leads"');
    expect(prompt).toContain("t1 (Welcome SMS, SMS)");
    expect(prompt).toContain("NEGOTIATE (Negotiate)");
    expect(prompt).toContain("Reply with the JSON only.");
  });

  it("accepts a journey built only from what the organisation has", () => {
    const out = parseJourneyDraft(reply(good), ctx);
    expect(out).toMatchObject({ ok: true });
    if (!out.ok || !("journey" in out)) throw new Error("expected a journey");
    expect(out.journey).toMatchObject({
      name: "Welcome new leads",
      trigger: "LEAD_CREATED",
      triggerValue: null,
      stopOnReply: false,
      stopOnStage: false,
    });
    expect(out.journey.steps.map((s) => s.action)).toEqual([
      "SEND_TEMPLATE",
      "BRANCH",
      "CREATE_TASK",
    ]);
    expect(out.journey.steps[2]).toMatchObject({ taskTitle: "Call them", taskKind: "CALL" });
  });

  it("reads a reply wrapped in a code fence", () => {
    expect(parseJourneyDraft("```json\n" + reply(good) + "\n```", ctx).ok).toBe(true);
  });

  it("passes on what Brutus says cannot be done", () => {
    expect(
      parseJourneyDraft(
        JSON.stringify({ journey: null, cannot: "Journeys cannot post letters." }),
        ctx,
      ),
    ).toEqual({ ok: true, cannot: "Journeys cannot post letters." });
  });

  it.each([
    ["not JSON", "Sure, here is your journey"],
    ["no journey and no reason", JSON.stringify({ journey: null })],
    [
      "a template we do not have",
      reply({ ...good, steps: [{ waitDays: 0, action: "SEND_TEMPLATE", templateId: "t9" }] }),
    ],
    ["an unknown trigger", reply({ ...good, trigger: "FULL_MOON" })],
    ["a stage we do not have", reply({ ...good, trigger: "DEAL_STAGE", triggerValue: "SIGNING" })],
    [
      "a status that is not a lead status",
      reply({ ...good, trigger: "LEAD_STATUS", triggerValue: "HAPPY" }),
    ],
    ["an unknown action", reply({ ...good, steps: [{ waitDays: 0, action: "SEND_FAX" }] })],
    [
      "a wait out of range",
      reply({ ...good, steps: [{ waitDays: 400, action: "CREATE_TASK", taskTitle: "x" }] }),
    ],
    ["a task with no title", reply({ ...good, steps: [{ waitDays: 0, action: "CREATE_TASK" }] })],
    ["no steps", reply({ ...good, steps: [] })],
    ["no name", reply({ ...good, name: " " })],
    [
      "a branch that jumps backwards",
      reply({
        ...good,
        steps: [good.steps[0], { waitDays: 1, action: "BRANCH", branchOn: "REPLIED", branchTo: 0 }],
      }),
    ],
    [
      "a branch on a stage we do not have",
      reply({
        ...good,
        steps: [
          good.steps[0],
          {
            waitDays: 1,
            action: "BRANCH",
            branchOn: "DEAL_STAGE",
            branchValue: "SIGNING",
            branchTo: null,
          },
        ],
      }),
    ],
    ["a reply branch in a journey a reply ends", reply({ ...good, stopOnReply: true })],
  ])("refuses %s", (_name, text) => {
    expect(parseJourneyDraft(text, ctx).ok).toBe(false);
  });
});
