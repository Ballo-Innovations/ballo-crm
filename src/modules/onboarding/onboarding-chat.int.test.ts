import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { getIndustryView } from "@/modules/industry/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listSectorOptions } from "@/modules/sectors/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { chatTurn, finishChat, getChat, type ChatDeps } from "./chat-mutations";

// The "Just talk" setup chat against a real database, with Brutus and the web stubbed out.
const TAG = `obc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const noBrutus: Partial<ChatDeps> = {
  extract: async () => null,
  fetch: async () => ({ ok: false, reason: "unreachable" }) as never,
};
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let school: TestOrg;
let admin: SessionUser;
let member: SessionUser;

beforeAll(async () => {
  school = await createTestOrg(TAG);
  await db.organisation.update({ where: { id: school.id }, data: { onboardedAt: null } });
  admin = await school.user("admin", "ADMIN");
  member = await school.user("rep", "REP");
}, 60_000);

afterAll(async () => {
  await school.remove();
}, 60_000);

describe("the setup chat", () => {
  it("is for admins only", async () => {
    expect((await caught(chatTurn(member, { text: "We're a school" }))).code).toBe("FORBIDDEN");
    expect((await caught(getChat(member))).code).toBe("FORBIDDEN");
  });

  it("refuses an empty message", async () => {
    expect((await caught(chatTurn(admin, { text: "   " }, noBrutus))).code).toBe("VALIDATION");
  });

  it("saves every turn, so a reload resumes, and writes an audit row", async () => {
    await chatTurn(admin, { text: "We're a college in Kabwe" }, noBrutus);
    const org = await db.organisation.findUnique({ where: { id: school.id } });
    expect(org?.onboardingStep).toBe("groups");
    const resumed = await getChat(admin);
    expect(resumed.pack).toBe("school");
    const audits = await school.db.auditLog.count({ where: { entityId: school.id } });
    expect(audits).toBeGreaterThan(0);
  });

  it("uses Brutus's reading when the rules cannot tell", async () => {
    const s = await chatTurn(
      admin,
      { text: "the tour thing should be Open day please" },
      {
        ...noBrutus,
        extract: (async () => ({
          values: { action: "rename", name: "Campus tour", newName: "Open day" },
          fields: {},
          dropped: [],
        })) as unknown as ChatDeps["extract"],
      },
    );
    expect(s.stages).toContain("Open day");
  });

  it("refuses to finish before the questions are answered", async () => {
    expect((await caught(finishChat(admin))).code).toBe("VALIDATION");
  });

  it("reads products off the website when it can", async () => {
    await chatTurn(admin, { text: "Primary, Boarding" }, noBrutus);
    const s = await chatTurn(
      admin,
      { text: "kabwecollege.ac.zm" },
      {
        fetch: async () =>
          ({
            ok: true,
            page: {
              url: "",
              finalUrl: "",
              kind: "html",
              title: null,
              text: "We offer Diploma in Agriculture",
              contentHash: "h",
            },
          }) as never,
        extract: (async () => ({
          values: { products: ["Diploma in Agriculture"] },
          fields: {},
          dropped: [],
        })) as unknown as ChatDeps["extract"],
      },
    );
    expect(s.step).toBe(3);
    expect(s.products).toEqual(["Diploma in Agriculture"]);
  });

  it("Enter applies stages, words, sectors and products, and clears the draft", async () => {
    await finishChat(admin);
    const org = await db.organisation.findUnique({ where: { id: school.id } });
    expect(org?.onboardedAt).not.toBeNull();
    expect(org?.onboardingDraft).toBeNull();
    expect((await getIndustryView(school.id)).pack).toBe("school");
    const stages = (await getStageConfig(school.db)).map((s) => s.name);
    expect(stages).toContain("Open day");
    expect(stages).toContain("Enrolled");
    expect((await listSectorOptions(school.db)).map((s) => s.name)).toEqual(
      expect.arrayContaining(["Primary", "Boarding"]),
    );
    const products = await school.db.product.findMany();
    expect(products.map((p) => p.name)).toContain("Diploma in Agriculture");
  });

  it("does not take more turns once the workspace is set up", async () => {
    expect((await caught(chatTurn(admin, { text: "undo" }, noBrutus))).code).toBe("CONFLICT");
  });
});
