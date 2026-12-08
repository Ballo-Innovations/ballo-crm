import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { chatTurn, getChat, type ChatDeps } from "@/modules/onboarding/chat-mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createOrganisation } from "./mutations";
import { memberIn } from "./queries";

// "New workspace" from the sidebar: the dialog creates a workspace and runs its setup chat while
// the session stays on the current one, so every call acts as the person in the new workspace.
const TAG = `nw${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const made: string[] = [];
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const noBrutus: Partial<ChatDeps> = {
  draft: async () => null,
  search: async () => [],
  fetch: async () => ({ ok: false, reason: "unreachable" }) as never,
};

let home: TestOrg;
let rep: SessionUser;
let other: SessionUser;

beforeAll(async () => {
  home = await createTestOrg(TAG);
  rep = await home.user("rep", "REP");
  other = await home.user("other", "ADMIN");
}, 60_000);

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { organisationId: { in: made } } });
  await db.membership.deleteMany({ where: { organisationId: { in: made } } });
  await db.organisation.deleteMany({ where: { id: { in: made } } });
  await home.remove();
}, 60_000);

describe("a new workspace set up from the dialog", () => {
  it("acts as its admin there, while the session user stays a rep at home", async () => {
    const created = await createOrganisation(rep, { company: `${TAG} Kafue Agro` });
    made.push(created.id);

    const there = await memberIn(rep, created.id);
    expect(there).toMatchObject({ id: rep.id, organisationId: created.id, role: "ADMIN" });
    expect(rep).toMatchObject({ organisationId: home.id, role: "REP" });

    // The setup chat runs in the new workspace, not the home one.
    const start = await getChat(there);
    expect(start.step).toBe(0);
    await chatTurn(there, { text: "We pack maize meal and stock feed in Kabwe" }, noBrutus);
    const saved = await db.organisation.findUniqueOrThrow({ where: { id: created.id } });
    expect(saved.onboardingDraft).not.toBeNull();
    const untouched = await db.organisation.findUniqueOrThrow({ where: { id: home.id } });
    expect(untouched.onboardingDraft).toBeNull();
  });

  it("refuses a workspace the person is not in, or one that is suspended", async () => {
    const created = await createOrganisation(rep, { company: `${TAG} Second` });
    made.push(created.id);

    expect((await caught(memberIn(other, created.id))).code).toBe("NOT_FOUND");

    await db.organisation.update({ where: { id: created.id }, data: { status: "SUSPENDED" } });
    expect((await caught(memberIn(rep, created.id))).code).toBe("NOT_FOUND");
  });
});
