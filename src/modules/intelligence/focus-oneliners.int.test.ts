import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Transport } from "@/lib/narrative-client";

import { withFocusOneLiners } from "./mutations";
import { listFocus } from "./queries";

// E5-04: every Focus List row gets a one-liner from src/lib/llm.ts, cached in AiArtifact as
// FOCUS_ONELINER, with the template when Brutus is not available. Brutus is a fake transport.
const TAG = `fo${Date.now().toString(36)}`;
const DAY = 86_400_000;
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
let rep: SessionUser;
let accountId = "";
const dealIds: string[] = [];
const env = { url: "https://brutus.test", apiKey: "test-key" };
const silent = { warn: () => {} };

function fakeBrutus(reply: (prompt: string) => string) {
  let calls = 0;
  const transport: Transport = async ({ body }) => {
    calls += 1;
    // E5-07: the crm-narrative task is sent the facts as a list, not one prompt string.
    const prompt = (body as { payload: { facts: string[] } }).payload.facts.join("\n");
    return { status: 200, body: { success: true, data: { text: reply(prompt) } } };
  };
  return { transport, calls: () => calls };
}
const artifacts = () =>
  db.aiArtifact.findMany({ where: { kind: "FOCUS_ONELINER", refId: { in: dealIds } } });

beforeAll(async () => {
  const u = await db.user.create({
    data: { email: `${TAG}@test.local`, name: TAG, password: "x", role: "REP" },
  });
  rep = { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  accountId = (
    await db.account.create({ data: { name: `${TAG} Co`, sector: "MINING", ownerId: u.id } })
  ).id;
  for (const [name, closeIn] of [
    ["Alpha", 10],
    ["Beta", 90],
  ] as const) {
    const d = await db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount: 500_000_00,
        weightedValue: name === "Alpha" ? 300_000_00 : 200_000_00,
        stage: "NEGOTIATE",
        grade: "GOLD",
        score: 60,
        productCodes: ["COLO"],
        ownerId: u.id,
        closeDate: new Date(NOW.getTime() + closeIn * DAY),
        lastActivityAt: new Date(NOW.getTime() - DAY),
        explanation: { nextBestActions: ["Add a technical stakeholder"] },
      },
    });
    dealIds.push(d.id);
  }
});

afterAll(async () => {
  await db.aiArtifact.deleteMany({ where: { refId: { in: dealIds } } });
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: rep.id } });
});

describe("withFocusOneLiners", () => {
  it("with BRUTUS_API_KEY unset every row shows its template, nothing is stored, nothing throws", async () => {
    const list = await withFocusOneLiners(await listFocus(rep, NOW), {
      env: { url: env.url, apiKey: undefined },
      ...silent,
    });
    expect(list.items.map((i) => [i.name, i.reason, i.reasonSource])).toEqual([
      [`${TAG} Alpha`, "Closes in 10 days. Next: add a technical stakeholder.", "template"],
      [
        `${TAG} Beta`,
        "Gold deal in Negotiate, K200K weighted. Next: add a technical stakeholder.",
        "template",
      ],
    ]);
    expect(await artifacts()).toEqual([]);
  });

  it("with Brutus every row gets its one-liner, cached as FOCUS_ONELINER", async () => {
    const brutus = fakeBrutus((prompt) =>
      prompt.includes("Alpha")
        ? "Closes in 10 days, so add a technical stakeholder today."
        : "A Gold deal in Negotiate: add a technical stakeholder to keep it moving.",
    );
    const list = await withFocusOneLiners(await listFocus(rep, NOW), {
      env,
      transport: brutus.transport,
      ...silent,
    });
    expect(brutus.calls()).toBe(2);
    expect(list.items.map((i) => [i.reason, i.reasonSource])).toEqual([
      ["Closes in 10 days, so add a technical stakeholder today.", "ai"],
      ["A Gold deal in Negotiate: add a technical stakeholder to keep it moving.", "ai"],
    ]);
    const stored = await artifacts();
    expect(stored).toHaveLength(2);
    expect(stored.every((a) => a.kind === "FOCUS_ONELINER")).toBe(true);
  });

  it("a reload makes no new call, even with Brutus gone", async () => {
    const brutus = fakeBrutus(() => "should not be asked");
    const again = await withFocusOneLiners(await listFocus(rep, NOW), {
      env,
      transport: brutus.transport,
      ...silent,
    });
    expect(brutus.calls()).toBe(0);
    expect(again.items[0]).toMatchObject({
      reason: "Closes in 10 days, so add a technical stakeholder today.",
      reasonSource: "ai",
    });
    const offline = await withFocusOneLiners(await listFocus(rep, NOW), {
      env: { url: undefined, apiKey: undefined },
      ...silent,
    });
    expect(offline.items.every((i) => i.reasonSource === "ai")).toBe(true);
  });

  it("a one-liner with a number that is not in the facts is replaced by the template", async () => {
    await db.aiArtifact.deleteMany({ where: { refId: { in: dealIds } } });
    const brutus = fakeBrutus(() => "There is a 90% chance this closes in 3 days.");
    const list = await withFocusOneLiners(await listFocus(rep, NOW), {
      env,
      transport: brutus.transport,
      ...silent,
    });
    expect(list.items.map((i) => i.reasonSource)).toEqual(["template", "template"]);
    expect(list.items[0]!.reason).toBe("Closes in 10 days. Next: add a technical stakeholder.");
    expect(await artifacts()).toEqual([]);
  });

  it("an empty list is returned as it is", async () => {
    expect(await withFocusOneLiners({ items: [], limit: 5 })).toEqual({ items: [], limit: 5 });
  });
});
