import { describe, expect, it } from "vitest";

import { acceptCaptureReply, capturePrompt, ruleCapture, type CaptureContext } from "./service";

// E21-09: a call or meeting read into a draft the person confirms. Brutus's reply is checked;
// without Brutus the words alone give a draft.
const deal: CaptureContext = {
  stages: [
    { key: "QUALIFY", name: "Qualify" },
    { key: "PROPOSE", name: "Proposal sent" },
  ],
  currentStage: "QUALIFY",
};
const account: CaptureContext = { stages: [], currentStage: null };
const reply = (o: object) => `Here it is: ${JSON.stringify(o)}`;

describe("Brutus's draft (E21-09)", () => {
  it("keeps a good reply, with tasks and a stage named by the organisation's own name", () => {
    expect(
      acceptCaptureReply(
        reply({
          type: "MEETING",
          title: "Site visit with Ruth",
          summary: "Ruth liked the plan and wants a written proposal by Friday.",
          tasks: [{ title: "Send the proposal", dueInDays: 3 }],
          stage: "Proposal sent",
        }),
        deal,
      ),
    ).toEqual({
      type: "MEETING",
      title: "Site visit with Ruth",
      summary: "Ruth liked the plan and wants a written proposal by Friday.",
      tasks: [{ title: "Send the proposal", dueInDays: 3 }],
      stage: "PROPOSE",
    });
  });

  it("drops a stage that is not an open stage, or is where the deal already is", () => {
    const base = { summary: "They will think about it over the weekend.", tasks: [] };
    expect(acceptCaptureReply(reply({ ...base, stage: "Closed won" }), deal)?.stage).toBeNull();
    expect(acceptCaptureReply(reply({ ...base, stage: "QUALIFY" }), deal)?.stage).toBeNull();
    expect(acceptCaptureReply(reply({ ...base, stage: "PROPOSE" }), account)?.stage).toBeNull();
  });

  it("cleans tasks: no empty titles, sane due days, at most five", () => {
    const d = acceptCaptureReply(
      reply({
        summary: "A long call about the renewal and pricing.",
        tasks: [
          { title: "" },
          { title: "Call back", dueInDays: 999 },
          ...Array.from({ length: 8 }, (_, i) => ({ title: `T${i}`, dueInDays: 2 })),
        ],
      }),
      account,
    );
    expect(d?.tasks[0]).toEqual({ title: "Call back", dueInDays: 1 });
    expect(d?.tasks).toHaveLength(5);
    expect(d?.type).toBe("CALL");
  });

  it("refuses a reply that is not a draft", () => {
    expect(acceptCaptureReply("Sorry, I can't help.", deal)).toBeNull();
    expect(acceptCaptureReply(reply({ summary: "ok" }), deal)).toBeNull();
  });

  it("the prompt names only the organisation's stages, and the text", () => {
    const p = capturePrompt("We met Ruth.", deal, "Mwansa Holdings");
    expect(p).toContain("Qualify, Proposal sent");
    expect(p).toContain("We met Ruth.");
    expect(capturePrompt("x", account, "y")).toContain('Leave "stage" null.');
  });
});

describe("the draft without Brutus (E21-09)", () => {
  it("summary from the first sentences, promises as tasks, kind from the words", () => {
    const d = ruleCapture(
      "Met Ruth at the office. She wants pricing for 40 seats. I will send the quote tomorrow. We should book a demo for the team.",
    );
    expect(d).toEqual({
      type: "MEETING",
      title: "Meeting",
      summary: "Met Ruth at the office. She wants pricing for 40 seats.",
      tasks: [
        { title: "I will send the quote tomorrow", dueInDays: 1 },
        { title: "We should book a demo for the team", dueInDays: 1 },
      ],
      stage: null,
    });
    expect(ruleCapture("Called John, no answer.").type).toBe("CALL");
    expect(ruleCapture("Budget approved.").type).toBe("NOTE");
  });
});
