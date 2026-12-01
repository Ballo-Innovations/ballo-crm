import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as intakePost } from "@/app/api/v1/leads/intake/route";
import { GET as leadsGet, POST as leadsPost } from "@/app/api/v1/leads/route";
import { hashApiKey } from "@/lib/api-key";
import { db } from "@/lib/db";

// E9-09: /api/v1/leads and /api/v1/leads/intake with a real API key, against a real database.
const TAG = `lr${Date.now().toString(36)}`;
const KEY = `ballo_${TAG}_secretkeyvalue0123456789`;
let userId = "";

const call = (
  handler: (req: Request) => Promise<Response>,
  path: string,
  body?: unknown,
  key: string | null = KEY,
) =>
  handler(
    new Request(`http://localhost/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeAll(async () => {
  const u = await db.user.create({
    data: { email: `${TAG}@example.test`, name: `${TAG} Rep`, password: "x", role: "REP" },
  });
  userId = u.id;
  await db.apiKey.create({ data: { userId, name: "Website", hash: hashApiKey(KEY) } });
});

afterAll(async () => {
  const leads = await db.lead.findMany({
    where: { company: { contains: TAG } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({ where: { entityId: { in: leads.map((l) => l.id) } } });
  await db.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
  await db.apiKey.deleteMany({ where: { userId } });
  await db.auditLog.deleteMany({ where: { actorId: userId } });
  await db.user.deleteMany({ where: { id: userId } });
  await db.$disconnect();
});

describe("POST /api/v1/leads/intake", () => {
  it("creates a lead for a valid key: 201, then 200 DUPLICATE for the same externalId", async () => {
    const body = {
      company: `${TAG} Livingstone Lodges`,
      email: `bookings@${TAG}-lodges.zm`,
      message: "Wi-Fi for 40 rooms",
      externalId: `${TAG}-form-1`,
      channel: "WEB_FORM",
    };
    const first = await call(intakePost, "/leads/intake", body);
    expect(first.status).toBe(201);
    const created = (await first.json()) as { data: { kind: string; leadId: string } };
    expect(created.data.kind).toBe("CREATED");

    const again = await call(intakePost, "/leads/intake", body);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      data: { kind: "DUPLICATE", leadId: created.data.leadId },
    });

    const lead = await db.lead.findUniqueOrThrow({ where: { id: created.data.leadId } });
    expect(lead).toMatchObject({ channel: "WEB_FORM", ownerId: userId });
  });

  // A request with no key at all never reaches the route: the middleware answers 401
  // (guardRoute, src/lib/auth-routes.test.ts).
  it("answers 401 for an unknown key and writes nothing", async () => {
    const body = { company: `${TAG} Nope`, email: `x@${TAG}-nope.zm` };
    expect((await call(intakePost, "/leads/intake", body, "ballo_wrong")).status).toBe(401);
    expect(await db.lead.count({ where: { company: `${TAG} Nope` } })).toBe(0);
  });

  it("answers 400 for a body that is not JSON or has no email or phone", async () => {
    expect((await call(intakePost, "/leads/intake", "{nope")).status).toBe(400);
    const res = await call(intakePost, "/leads/intake", { company: `${TAG} Ghost` });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "VALIDATION" } });
  });
});

describe("/api/v1/leads", () => {
  it("POST creates a plain lead (LeadInput) and GET lists it", async () => {
    const res = await call(leadsPost, "/leads", {
      company: `${TAG} Mazabuka Sugar Traders`,
      contactName: "Esther",
      email: `esther@${TAG}-sugar.zm`,
    });
    expect(res.status).toBe(201);
    const list = await call(leadsGet, `/leads?q=${encodeURIComponent(`${TAG} Mazabuka`)}`);
    expect(list.status).toBe(200);
    const json = (await list.json()) as { data: { company: string }[] };
    expect(json.data.map((l) => l.company)).toEqual([`${TAG} Mazabuka Sugar Traders`]);
  });
});
