import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { setMyLanguage } from "./mutations";
import { getMyLanguage } from "./queries";

// E21-20 against a real database: each person picks their own language (English by default),
// any role may, a draft translation is not offered in production, and the choice belongs to one
// membership in one organisation (ADR-005).
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let a: TestOrg;
let b: TestOrg;
let admin: SessionUser;
let reader: SessionUser;
let other: SessionUser;

beforeAll(async () => {
  a = await createTestOrg("lang-a");
  b = await createTestOrg("lang-b");
  admin = await a.user("admin", "ADMIN");
  reader = await a.user("reader", "READONLY");
  other = await b.user("admin", "ADMIN");
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("a person's interface language", () => {
  it("is English until they choose, with nothing to translate", async () => {
    const view = await getMyLanguage(admin, false);
    expect(view.code).toBe("en");
    expect(view.htmlLang).toBe("en");
    expect(view.messages).toEqual({});
    expect(view.languages.map((l) => l.code)).toEqual(["en", "bem", "nya", "toi"]);
  });

  it("is saved, audited and comes back with its messages", async () => {
    expect(await setMyLanguage(admin, { language: "nya" }, false)).toEqual({ language: "nya" });
    const view = await getMyLanguage(admin, false);
    expect(view.code).toBe("nya");
    expect(view.htmlLang).toBe("ny");
    expect(view.messages.Save).toBe("Sungani");
    const audit = await a.db.auditLog.findFirst({
      where: { entity: "Membership", actorId: admin.id },
      orderBy: { at: "desc" },
    });
    expect(audit?.action).toBe("UPDATE");
    expect(JSON.stringify(audit)).toContain("nya");
  });

  it("choosing the same language again writes nothing", async () => {
    const before = await a.db.auditLog.count({ where: { entity: "Membership" } });
    await setMyLanguage(admin, { language: "nya" }, false);
    expect(await a.db.auditLog.count({ where: { entity: "Membership" } })).toBe(before);
  });

  it("is one person's: a colleague still reads English", async () => {
    expect((await getMyLanguage(reader, false)).code).toBe("en");
  });

  it("can be chosen by a read-only member", async () => {
    await setMyLanguage(reader, { language: "toi" }, false);
    expect((await getMyLanguage(reader, false)).code).toBe("toi");
  });

  it("refuses a language the app does not have", async () => {
    const err = await caught(setMyLanguage(admin, { language: "fr" }, false));
    expect(err.code).toBe("VALIDATION");
    expect((await getMyLanguage(admin, false)).code).toBe("nya");
  });

  it("does not offer or accept a draft translation in production", async () => {
    const err = await caught(setMyLanguage(reader, { language: "bem" }, true));
    expect(err.code).toBe("VALIDATION");
    const view = await getMyLanguage(admin, true);
    expect(view.languages.map((l) => l.code)).toEqual(["en"]);
    // Chosen on stage, then opened in production: English, nothing lost.
    expect(view.code).toBe("en");
    expect(view.messages).toEqual({});
    expect(await setMyLanguage(admin, { language: "en" }, true)).toEqual({ language: "en" });
    await setMyLanguage(admin, { language: "nya" }, false);
  });

  it("a stored value the app no longer knows shows English", async () => {
    await a.db.membership.updateMany({ where: { userId: reader.id }, data: { language: "xx" } });
    expect((await getMyLanguage(reader, false)).code).toBe("en");
  });

  it("belongs to one organisation: another one's member is untouched", async () => {
    expect((await getMyLanguage(other, false)).code).toBe("en");
    await setMyLanguage(other, { language: "bem" }, false);
    expect((await getMyLanguage(other, false)).code).toBe("bem");
    expect((await getMyLanguage(admin, false)).code).toBe("nya");
    // A session naming an organisation the person is not in finds no membership.
    const stray = { ...admin, organisationId: b.id };
    expect((await caught(setMyLanguage(stray, { language: "toi" }, false))).code).toBe("NOT_FOUND");
    expect((await getMyLanguage(stray, false)).code).toBe("en");
  });
});
