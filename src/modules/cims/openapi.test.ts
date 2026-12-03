import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { newApiKeySchema } from "@/modules/cims/types";
import { leadInputSchema, stageChangeSchema } from "@/modules/pipeline/types";
import { WEBHOOK_EVENTS } from "@/modules/webhooks/types";

import { buildOpenApiDocument } from "./openapi";

// E8-04: /openapi.json is generated from the zod schemas, covers every route in the API spec
// and is a valid OpenAPI 3 document.

const HTTP = ["get", "post", "put", "patch", "delete"] as const;

/** Every `METHOD path` row of docs/02-architecture/03-api-spec.md. */
function specRoutes(): { method: string; path: string }[] {
  const md = readFileSync(join(process.cwd(), "docs/02-architecture/03-api-spec.md"), "utf8");
  const out: { method: string; path: string }[] = [];
  for (const line of md.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 3 || !cells[2]?.startsWith("/")) continue;
    for (const m of cells[1]!.split("/")) out.push({ method: m.toLowerCase(), path: cells[2] });
  }
  return out;
}

const doc = buildOpenApiDocument();
const jsonOf = (s: z.ZodType) => z.toJSONSchema(s, { io: "input", unrepresentable: "any" });

describe("buildOpenApiDocument", () => {
  it("lists every outgoing webhook event with the signed payload (E18-05)", () => {
    for (const e of WEBHOOK_EVENTS) {
      expect(doc.webhooks[e.key]?.post.requestBody).toMatchObject({
        content: { "application/json": { schema: { $ref: "#/components/schemas/WebhookEvent" } } },
      });
    }
    expect(doc.components.schemas.WebhookEvent?.description).toContain("X-BalloCRM-Signature");
  });

  it("includes every route and method in the API spec", () => {
    const routes = specRoutes();
    expect(routes.length).toBeGreaterThan(50);
    const missing = routes.filter((r) => !doc.paths[r.path]?.[r.method as (typeof HTTP)[number]]);
    expect(missing).toEqual([]);
  });

  it("takes request bodies from the zod schemas the app validates with", () => {
    const body = (path: string, method: (typeof HTTP)[number]) =>
      doc.paths[path]?.[method]?.requestBody?.content["application/json"]?.schema;
    expect(body("/leads", "post")).toEqual({ $ref: "#/components/schemas/LeadInput" });
    expect(doc.components.schemas.LeadInput).toEqual(stripMeta(jsonOf(leadInputSchema)));
    expect(doc.components.schemas.StageChange).toEqual(stripMeta(jsonOf(stageChangeSchema)));
    expect(doc.components.schemas.NewApiKey).toEqual(stripMeta(jsonOf(newApiKeySchema)));
  });

  it("is a structurally valid OpenAPI 3.1 document", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.title).toBeTruthy();
    expect(doc.info.version).toBeTruthy();
    expect(doc.servers[0]?.url).toBe("/api/v1");
    expect(doc.components.securitySchemes.bearerAuth).toEqual({ type: "http", scheme: "bearer" });

    const ids = new Set<string>();
    for (const [path, item] of Object.entries(doc.paths)) {
      expect(path.startsWith("/")).toBe(true);
      const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const m of HTTP) {
        const op = item[m];
        if (!op) continue;
        expect(op.operationId).toBeTruthy();
        expect(ids.has(op.operationId)).toBe(false);
        ids.add(op.operationId);
        expect(Object.keys(op.responses).length).toBeGreaterThan(0);
        const declared = (op.parameters ?? []).filter((p) => p.in === "path").map((p) => p.name);
        expect(declared.sort()).toEqual([...params].sort());
        for (const p of op.parameters ?? []) if (p.in === "path") expect(p.required).toBe(true);
      }
    }
    // Every $ref points at a schema that exists.
    for (const ref of JSON.stringify(doc).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)) {
      expect(doc.components.schemas[ref[1]!]).toBeDefined();
    }
  });

  it("marks public routes as needing no auth and the rest as bearer or session", () => {
    expect(doc.paths["/openapi.json"]?.get?.security).toEqual([]);
    expect(doc.paths["/sign/{token}"]?.post?.security).toEqual([]);
    expect(doc.paths["/webhooks/email/inbound"]?.post?.security).toEqual([]);
    expect(doc.security).toEqual([{ bearerAuth: [] }]);
    expect(doc.paths["/accounts"]?.get?.security).toBeUndefined();
  });
});

function stripMeta(s: Record<string, unknown>) {
  const { $schema: _drop, ...rest } = s;
  return rest;
}
