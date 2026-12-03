import { z } from "zod";

import { committeeAddSchema, committeeUpdateSchema } from "@/modules/abm/types";
import { contactInputSchema } from "@/modules/accounts/types";
import { apiCaseSchema } from "@/modules/cases/types";
import { customFieldsInput } from "@/modules/customfields/types";
import { newApiKeySchema, newUserSchema, userChangeSchema } from "@/modules/cims/types";
import { logEventInputSchema } from "@/modules/engagement/types";
import { inboundEmailSchema } from "@/modules/integrations/email-inbound/types";
import { mergeLeadSchema, rejectLeadSchema, updateLeadSourceSchema } from "@/modules/leadgen/types";
import { apiLeadSchema } from "@/modules/pipeline/intake/types";
import { balloAdsWebhookSchema } from "@/modules/integrations/service";
import { SIGNATURE_HEADER } from "@/modules/webhooks/service";
import { TEST_EVENT, WEBHOOK_EVENTS } from "@/modules/webhooks/types";
import {
  activityInputSchema,
  convertLeadSchema,
  leadInputSchema,
  opportunityInputSchema,
  stageChangeSchema,
} from "@/modules/pipeline/types";
import { consoleCommandSchema } from "@/modules/platform/types";

/**
 * The OpenAPI 3.1 document served at /openapi.json (E8-04). Request bodies are generated from
 * the same zod schemas the server actions and routes validate with (`z.toJSONSchema`), so the
 * document cannot drift from the validation. Routes follow docs/02-architecture/03-api-spec.md.
 */

// Bodies for spec routes whose module has no zod schema yet. When a module ships its own,
// import it here instead.
const accountInputSchema = z.object({
  name: z.string().min(1).max(160),
  sector: z.string().nullable().optional(),
  tier: z.string().nullable().optional(),
  customFields: customFieldsInput,
});
const accountPlanSchema = z.object({
  objectives: z.string().max(4000).optional(),
  playbook: z.array(z.object({ label: z.string(), done: z.boolean() })).optional(),
});
const contractInputSchema = z.object({
  templateId: z.string().min(1),
  accountId: z.string().min(1),
  opportunityId: z.string().nullable().optional(),
  fields: z.record(z.string(), z.string()).optional(),
});
const contractSendSchema = z.object({
  signers: z.array(z.object({ name: z.string().min(1), email: z.email() })).min(1),
});
const signSchema = z.object({ signatureDataUrl: z.string().startsWith("data:image/") });
const committeeRemoveSchema = z.object({ contactId: z.string().min(1) });
const smsSendSchema = z.object({ to: z.string().min(1), body: z.string().min(1).max(918) });
const callSchema = z.object({ contactId: z.string().min(1) });
const erpPushSchema = z.object({ opportunityId: z.string().min(1) });
const espfSyncSchema = z.object({ accountId: z.string().min(1).optional() });

/** Named schemas: the key is the component name in the document. */
const SCHEMAS = {
  LeadInput: leadInputSchema,
  LeadIntake: apiLeadSchema,
  ConvertLead: convertLeadSchema,
  RejectLead: rejectLeadSchema,
  MergeLead: mergeLeadSchema,
  LeadSourceUpdate: updateLeadSourceSchema,
  AccountInput: accountInputSchema,
  ContactInput: contactInputSchema,
  EngagementEventInput: logEventInputSchema,
  AccountPlan: accountPlanSchema,
  OpportunityInput: opportunityInputSchema,
  StageChange: stageChangeSchema,
  ActivityInput: activityInputSchema,
  CommitteeAdd: committeeAddSchema,
  CommitteeUpdate: committeeUpdateSchema,
  CommitteeRemove: committeeRemoveSchema,
  ContractInput: contractInputSchema,
  ContractSend: contractSendSchema,
  Sign: signSchema,
  NewUser: newUserSchema,
  UserChange: userChangeSchema,
  NewApiKey: newApiKeySchema,
  InboundEmail: inboundEmailSchema,
  BalloAdsWebhook: balloAdsWebhookSchema,
  SmsSend: smsSendSchema,
  Call: callSchema,
  ErpPush: erpPushSchema,
  EspfSync: espfSyncSchema,
  PlatformCommand: consoleCommandSchema,
  CaseIntake: apiCaseSchema,
} satisfies Record<string, z.ZodType>;

type SchemaName = keyof typeof SCHEMAS;
type Method = "get" | "post" | "put" | "patch" | "delete";

interface RouteDef {
  method: Method;
  path: string;
  summary: string;
  /** Who may call it, as in the API spec. */
  role: string;
  body?: SchemaName;
  /** A list: takes ?page&pageSize&q&sort and answers with meta. */
  list?: boolean;
  query?: string[];
  /** No API key or session (signing links, webhooks with their own HMAC, this document). */
  public?: boolean;
  /** Served outside /api/v1. */
  root?: boolean;
}

const ROUTES: RouteDef[] = [
  { method: "get", path: "/leads", summary: "List leads", role: "REP+", list: true },
  { method: "post", path: "/leads", summary: "Create a lead", role: "REP+", body: "LeadInput" },
  {
    method: "post",
    path: "/cases",
    summary: "Send in a support case from a help desk (the same source and reference is made once)",
    role: "REP+",
    body: "CaseIntake",
  },
  {
    method: "post",
    path: "/leads/intake",
    summary: "Send in a lead from another system (deduped and matched to contacts)",
    role: "REP+",
    body: "LeadIntake",
  },
  {
    method: "post",
    path: "/leads/{id}/convert",
    summary: "Convert a lead to an account and a Qualify deal",
    role: "REP+",
    body: "ConvertLead",
  },
  {
    method: "post",
    path: "/leads/{id}/accept",
    summary: "Accept a suggested lead: it becomes New, with its owner",
    role: "REP+",
  },
  {
    method: "post",
    path: "/leads/{id}/reject",
    summary: "Reject a suggested lead, with the reason",
    role: "REP+",
    body: "RejectLead",
  },
  {
    method: "post",
    path: "/leads/{id}/merge",
    summary: "Merge a suggested lead into an open lead",
    role: "REP+",
    body: "MergeLead",
  },
  {
    method: "get",
    path: "/custom-fields",
    summary: "The organisation's active custom fields: keys, types and choices for customFields",
    role: "REP+",
  },
  {
    method: "get",
    path: "/accounts",
    summary: "List accounts",
    role: "REP+",
    list: true,
    query: ["sector", "tier", "lifecycle", "dir"],
  },
  {
    method: "post",
    path: "/accounts",
    summary: "Create an account",
    role: "REP+",
    body: "AccountInput",
  },
  {
    method: "get",
    path: "/accounts/{id}",
    summary: "Account 360",
    role: "REP+",
    query: ["include"],
  },
  {
    method: "patch",
    path: "/accounts/{id}",
    summary: "Update an account",
    role: "REP+",
    body: "AccountInput",
  },
  {
    method: "get",
    path: "/accounts/{id}/contacts",
    summary: "List an account's contacts",
    role: "REP+",
    list: true,
  },
  {
    method: "post",
    path: "/accounts/{id}/contacts",
    summary: "Add a contact",
    role: "REP+",
    body: "ContactInput",
  },
  {
    method: "get",
    path: "/accounts/{id}/events",
    summary: "List engagement events",
    role: "REP+",
    list: true,
  },
  {
    method: "post",
    path: "/accounts/{id}/events",
    summary: "Log an engagement event",
    role: "REP+",
    body: "EngagementEventInput",
  },
  {
    method: "get",
    path: "/accounts/{id}/plan",
    summary: "Account plan and playbook",
    role: "MARKETING, MANAGER",
  },
  {
    method: "put",
    path: "/accounts/{id}/plan",
    summary: "Save the account plan",
    role: "MARKETING, MANAGER",
    body: "AccountPlan",
  },
  {
    method: "get",
    path: "/accounts/{id}/recommendations",
    summary: "Product recommendations",
    role: "REP+",
  },
  {
    method: "post",
    path: "/accounts/{id}/recommendations/regenerate",
    summary: "Re-run the rules and the narrative",
    role: "MANAGER",
  },
  {
    method: "get",
    path: "/opportunities",
    summary: "List opportunities",
    role: "REP+",
    list: true,
    query: ["stage", "grade", "ownerId"],
  },
  {
    method: "post",
    path: "/opportunities",
    summary: "Create an opportunity",
    role: "REP+",
    body: "OpportunityInput",
  },
  { method: "get", path: "/opportunities/{id}", summary: "An opportunity", role: "REP+" },
  {
    method: "patch",
    path: "/opportunities/{id}",
    summary: "Update an opportunity",
    role: "REP+",
    body: "OpportunityInput",
  },
  {
    method: "post",
    path: "/opportunities/{id}/stage",
    summary: "Move a deal to a stage (lost needs a reason)",
    role: "REP+",
    body: "StageChange",
  },
  {
    method: "get",
    path: "/opportunities/{id}/score",
    summary: "Score and grade with the explanation",
    role: "REP+",
  },
  {
    method: "get",
    path: "/opportunities/{id}/committee",
    summary: "Buying committee",
    role: "REP+",
  },
  {
    method: "post",
    path: "/opportunities/{id}/committee",
    summary: "Add a committee member",
    role: "REP+",
    body: "CommitteeAdd",
  },
  {
    method: "delete",
    path: "/opportunities/{id}/committee",
    summary: "Remove a committee member",
    role: "REP+",
    body: "CommitteeRemove",
  },
  {
    method: "get",
    path: "/pipeline/kanban",
    summary: "Kanban columns with weighted totals",
    role: "REP+",
  },
  { method: "get", path: "/pipeline/focus", summary: "Ranked focus list", role: "REP+" },
  {
    method: "get",
    path: "/dashboards/executive",
    summary: "Executive dashboard",
    role: "MANAGER+",
  },
  { method: "get", path: "/dashboards/sales", summary: "Sales dashboard", role: "REP+" },
  { method: "get", path: "/vsi", summary: "Vertical Sales Index", role: "MANAGER+" },
  { method: "get", path: "/vsi/{sector}", summary: "Sector drilldown", role: "MANAGER+" },
  {
    method: "get",
    path: "/insights",
    summary: "Insights feed",
    role: "REP+",
    list: true,
    query: ["dismissed"],
  },
  {
    method: "post",
    path: "/insights/{id}/dismiss",
    summary: "Dismiss an insight",
    role: "REP+",
  },
  {
    method: "get",
    path: "/contracts",
    summary: "List contracts",
    role: "LEGAL, MANAGER",
    list: true,
  },
  {
    method: "post",
    path: "/contracts",
    summary: "Create a contract from a template",
    role: "LEGAL, MANAGER",
    body: "ContractInput",
  },
  {
    method: "post",
    path: "/contracts/{id}/generate",
    summary: "Render the PDF to storage",
    role: "LEGAL",
  },
  {
    method: "post",
    path: "/contracts/{id}/send",
    summary: "Send for signature",
    role: "LEGAL",
    body: "ContractSend",
  },
  {
    method: "get",
    path: "/contracts/renewals",
    summary: "Contracts ending soon",
    role: "LEGAL, MANAGER",
    query: ["withinDays"],
  },
  {
    method: "get",
    path: "/sign/{token}",
    summary: "Signing page data",
    role: "public",
    public: true,
  },
  {
    method: "post",
    path: "/sign/{token}",
    summary: "Sign",
    role: "public",
    public: true,
    body: "Sign",
  },
  {
    method: "get",
    path: "/admin/audit",
    summary: "Audit log",
    role: "ADMIN",
    list: true,
    query: ["entity", "actor", "from", "to"],
  },
  { method: "get", path: "/admin/users", summary: "List users", role: "ADMIN" },
  {
    method: "post",
    path: "/admin/users",
    summary: "Invite a user",
    role: "ADMIN",
    body: "NewUser",
  },
  {
    method: "patch",
    path: "/admin/users/{id}",
    summary: "Change a user's role or status",
    role: "ADMIN",
    body: "UserChange",
  },
  {
    method: "delete",
    path: "/admin/users",
    summary: "Deactivate users (see /admin/users/{id})",
    role: "ADMIN",
  },
  { method: "get", path: "/admin/api-keys", summary: "List API keys", role: "ADMIN" },
  {
    method: "post",
    path: "/admin/api-keys",
    summary: "Create an API key (shown once)",
    role: "ADMIN",
    body: "NewApiKey",
  },
  {
    method: "delete",
    path: "/admin/api-keys",
    summary: "Revoke API keys (see /admin/api-keys/{id})",
    role: "ADMIN",
  },
  {
    method: "delete",
    path: "/admin/api-keys/{id}",
    summary: "Revoke an API key",
    role: "ADMIN",
  },
  {
    method: "post",
    path: "/admin/data/export/{accountId}",
    summary: "Data-protection export (JSON)",
    role: "ADMIN",
  },
  {
    method: "post",
    path: "/admin/data/erase/{accountId}",
    summary: "Anonymise an account's contacts",
    role: "ADMIN",
  },
  {
    method: "post",
    path: "/admin/jobs/nightly",
    summary: "Run the nightly recompute job now",
    role: "ADMIN",
  },
  {
    method: "get",
    path: "/admin/lead-sources",
    summary: "List the lead sources with status, settings, runs and use (secrets never returned)",
    role: "ADMIN",
  },
  {
    method: "patch",
    path: "/admin/lead-sources/{key}",
    summary: "Turn a lead source on or off and set its interval, threshold and settings",
    role: "ADMIN",
    body: "LeadSourceUpdate",
  },
  {
    method: "post",
    path: "/admin/lead-sources/{key}/run",
    summary: "Run one lead source now and return the run's counts",
    role: "ADMIN",
  },
  // The platform console (E12-14): Ballo staff only, by session; 404 for everyone else.
  {
    method: "get",
    path: "/platform/organisations",
    summary: "List every organisation (platform admins only, by session; 404 otherwise)",
    role: "platform admin",
  },
  {
    method: "patch",
    path: "/platform/organisations/{id}",
    summary:
      "Suspend, reactivate, activate, re-plan or re-date an organisation (platform admins only)",
    role: "platform admin",
    body: "PlatformCommand",
  },
  {
    method: "post",
    path: "/webhooks/email/inbound",
    // The organisation the event is for (ADR-005); an unknown one answers 401.
    query: ["org"],
    summary: "Inbound email for the organisation named by ?org (HMAC signed)",
    role: "public (HMAC)",
    public: true,
    body: "InboundEmail",
  },
  {
    method: "post",
    path: "/webhooks/balloads",
    // The organisation the event is for (ADR-005); an unknown one answers 401.
    query: ["org"],
    summary: "BalloAds delivery and reply events for the organisation named by ?org (HMAC signed)",
    role: "public (HMAC)",
    public: true,
    body: "BalloAdsWebhook",
  },
  {
    method: "post",
    path: "/admin/channel-connections/{provider}/connect",
    summary: "Start connecting a channel account (OAuth); answers the provider's consent URL",
    role: "ADMIN",
  },
  {
    method: "delete",
    path: "/admin/channel-connections/{id}",
    summary: "Disconnect a channel account: tokens revoked and deleted, its sources stopped",
    role: "ADMIN",
  },
  {
    method: "get",
    path: "/webhooks/leads/{source}",
    // The organisation, for a source verified with its own secret (ADR-005).
    query: ["org", "hub.mode", "hub.verify_token", "hub.challenge"],
    summary: "Lead source webhook subscription challenge (echoes hub.challenge)",
    role: "public (signed)",
    public: true,
  },
  {
    method: "post",
    path: "/webhooks/leads/{source}",
    query: ["org"],
    summary:
      "Lead source callback, verified with the source's verifier; `meta` routes the Meta app's callback to its sources",
    role: "public (signed)",
    public: true,
  },
  {
    method: "post",
    path: "/integrations/sms/send",
    summary: "Send an SMS",
    role: "REP+",
    body: "SmsSend",
  },
  {
    method: "post",
    path: "/integrations/telephony/call",
    summary: "Click to call",
    role: "REP+",
    body: "Call",
  },
  {
    method: "post",
    path: "/integrations/erp/push-order",
    summary: "Push an order to the ERP",
    role: "MANAGER",
    body: "ErpPush",
  },
  {
    method: "post",
    path: "/integrations/espf/sync",
    summary: "Sync with eSPF",
    role: "MANAGER",
    body: "EspfSync",
  },
  {
    method: "get",
    path: "/search",
    summary: "Global search across records",
    role: "REP+",
    query: ["q"],
  },
  { method: "get", path: "/health", summary: "Health check", role: "public", public: true },
  {
    method: "get",
    path: "/openapi.json",
    summary: "This document",
    role: "public",
    public: true,
    root: true,
  },
];

// The committee also takes a PATCH (E3-02 changes a member's role or engaged flag).
ROUTES.push({
  method: "patch",
  path: "/opportunities/{id}/committee",
  summary: "Change a committee member",
  role: "REP+",
  body: "CommitteeUpdate",
});

interface Parameter {
  name: string;
  in: "path" | "query";
  required: boolean;
  schema: { type: string };
}
interface Operation {
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  parameters?: Parameter[];
  requestBody?: {
    required: boolean;
    content: Record<string, { schema: { $ref: string } }>;
  };
  responses: Record<string, { description: string; content?: Record<string, unknown> }>;
  security?: never[];
  servers?: { url: string }[];
}
type PathItem = Partial<Record<Method, Operation>>;

export interface OpenApiDocument {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  servers: { url: string }[];
  security: { bearerAuth: never[] }[];
  paths: Record<string, PathItem>;
  /** Outgoing record events (E18-05): what we POST to an organisation's own endpoints. */
  webhooks: Record<string, { post: Record<string, unknown> }>;
  components: {
    schemas: Record<string, Record<string, unknown>>;
    securitySchemes: { bearerAuth: { type: "http"; scheme: "bearer" } };
  };
}

function toJson(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  });
  return rest;
}

function operationId(r: RouteDef): string {
  const words = r.path
    .split("/")
    .filter(Boolean)
    .map((s) => s.replace(/[{}.]/g, "").replace(/-(\w)/g, (_m, c: string) => c.toUpperCase()))
    .map((s, i) => (r.path.split("/").filter(Boolean)[i]!.startsWith("{") ? `By${cap(s)}` : s))
    .map(cap);
  return r.method + words.join("");
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const ENVELOPE = { $ref: "#/components/schemas/Envelope" };
const ERROR = { $ref: "#/components/schemas/Error" };

function operation(r: RouteDef): Operation {
  const pathParams: Parameter[] = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({
    name: m[1]!,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  const queryNames = [...(r.list ? ["page", "pageSize", "q", "sort"] : []), ...(r.query ?? [])];
  const queryParams: Parameter[] = [...new Set(queryNames)].map((name) => ({
    name,
    in: "query",
    required: false,
    schema: { type: "string" },
  }));
  const parameters = [...pathParams, ...queryParams];

  const ok = r.method === "post" && r.body && !r.public ? "201" : "200";
  const op: Operation = {
    operationId: operationId(r),
    summary: r.summary,
    description: `Role: ${r.role}.`,
    tags: [cap(r.path.split("/")[1]!.replace(".json", ""))],
    responses: {
      [ok]: { description: "OK", content: { "application/json": { schema: ENVELOPE } } },
      ...(r.body ? { "400": errorResponse("Invalid input") } : {}),
      ...(r.public ? {} : { "401": errorResponse("No session or API key") }),
      ...(r.public ? {} : { "403": errorResponse("Role not allowed") }),
    },
  };
  if (parameters.length > 0) op.parameters = parameters;
  if (r.body) {
    op.requestBody = {
      required: true,
      content: { "application/json": { schema: { $ref: `#/components/schemas/${r.body}` } } },
    };
  }
  if (r.public) op.security = [];
  if (r.root) op.servers = [{ url: "/" }];
  return op;
}

function errorResponse(description: string) {
  return { description, content: { "application/json": { schema: ERROR } } };
}

/** The whole document. Pure: same input, same output. */
export function buildOpenApiDocument(): OpenApiDocument {
  const paths: Record<string, PathItem> = {};
  for (const r of ROUTES) {
    (paths[r.path] ??= {})[r.method] = operation(r);
  }
  const schemas: Record<string, Record<string, unknown>> = {
    Envelope: {
      type: "object",
      properties: { data: {}, meta: { type: "object" } },
      required: ["data"],
    },
    Error: {
      type: "object",
      properties: {
        error: {
          type: "object",
          properties: { code: { type: "string" }, message: { type: "string" } },
          required: ["code", "message"],
        },
      },
      required: ["error"],
    },
  };
  for (const [name, schema] of Object.entries(SCHEMAS)) schemas[name] = toJson(schema);
  schemas.WebhookEvent = {
    type: "object",
    description:
      "Sent as the JSON body of a POST to each endpoint that subscribes to the event. " +
      `\`${SIGNATURE_HEADER}\` holds \`sha256=<hex HMAC-SHA256 of the raw body with the endpoint's secret>\`; ` +
      "`X-BalloCRM-Event` the type and `X-BalloCRM-Delivery` the event id, the same on every retry " +
      "and resend. Answer with any 2xx within 10 seconds; anything else is retried after 1, 5, 30, " +
      "120 and 720 minutes. `data` holds the record under its kind (`lead`, `deal`, `quote`, " +
      "`contract`, `message`); amounts are integer ngwee.",
    properties: {
      id: { type: "string", description: "The event id, unique per event" },
      type: { type: "string", enum: [...WEBHOOK_EVENTS.map((e) => e.key), TEST_EVENT] },
      time: { type: "string", format: "date-time" },
      data: { type: "object" },
    },
    required: ["id", "type", "time", "data"],
  };
  const webhooks: OpenApiDocument["webhooks"] = {};
  for (const e of [...WEBHOOK_EVENTS, { key: TEST_EVENT, label: "Test event" }]) {
    webhooks[e.key] = {
      post: {
        operationId: `webhook${e.key.split(/[._]/).map(cap).join("")}`,
        summary: e.label,
        tags: ["Webhooks"],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/WebhookEvent" } },
          },
        },
        responses: { "200": { description: "Any 2xx: received" } },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "BalloCRM API",
      version: "1.0.0",
      description:
        "REST API for BalloCRM. Send `Authorization: Bearer <api key>` (Settings, API keys) or " +
        "use a signed-in session. Responses are `{ data, meta? }` or `{ error: { code, message } }`.",
    },
    servers: [{ url: "/api/v1" }],
    security: [{ bearerAuth: [] }],
    paths,
    webhooks,
    components: { schemas, securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } },
  };
}
