import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { chatTurn, finishChat, getSetupChecklist, type ChatDeps } from "./chat-mutations";

// D2: the "almost set up" checklist in the Brutus dock, read from the saved setup chat.
const TAG = `osc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const noBrutus: Partial<ChatDeps> = {
  draft: async () => null,
  search: async () => [],
  fetch: async () => ({ ok: false, reason: "unreachable" }) as never,
};

let org: TestOrg;
let admin: SessionUser;
let member: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  await db.organisation.update({
    where: { id: org.id },
    data: { onboardedAt: null, onboardingDraft: undefined, onboardingStep: null },
  });
  admin = await org.user("admin", "ADMIN");
  member = await org.user("rep", "REP");
}, 60_000);

afterAll(async () => {
  await org.remove();
}, 60_000);

describe("getSetupChecklist", () => {
  it("shows nothing to a non-admin", async () => {
    expect(await getSetupChecklist(member)).toBeNull();
  });

  it("starts at the first step before the chat has been answered", async () => {
    const c = await getSetupChecklist(admin);
    expect(c).toMatchObject({ done: 0, total: 3 });
    expect(c!.steps[0]!.current).toBe(true);
  });

  it("follows the saved conversation, then disappears once setup is finished", async () => {
    await chatTurn(admin, { text: "We're a school or college" }, noBrutus);
    expect((await getSetupChecklist(admin))!.done).toBe(1);
    await chatTurn(admin, { text: "Skip" }, noBrutus);
    await chatTurn(admin, { text: "We don't have one" }, noBrutus);
    expect((await getSetupChecklist(admin))!.done).toBe(3);
    await finishChat(admin);
    expect(await getSetupChecklist(admin)).toBeNull();
  });
});
