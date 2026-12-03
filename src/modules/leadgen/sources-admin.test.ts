import { describe, expect, it } from "vitest";
import { z } from "zod";

import { configErrors, configFields, configFromForm, fieldLabel, formValue } from "./config-form";
import { nextRunAt, SOURCE_PROVIDER, sourceSetup, sourceStatus, usageWindows } from "./service";
import { defineSource, emptyConfigSchema } from "./sources/define";
import { SOURCES, sourceDefinition } from "./sources/registry";
import type { AnySourceDefinition } from "./sources/types";
import { SOURCE_STATUS_LABEL, updateLeadSourceSchema } from "./types";

// E13-09: the Lead sources page's pure parts, from the ticket: a status per source (not built,
// not set up, off, on, failing, needs plan upgrade), next run, setup for webhook sources, plan
// use windows, and a settings form built from the source's zod config schema with field errors.

const AT = new Date("2026-12-03T08:00:00.000Z");

const keywordsSchema = z.object({
  keywords: z.array(z.string().min(2, "Each keyword needs two letters.")).min(1, "Add a keyword."),
  region: z.enum(["Lusaka", "Copperbelt"]).optional(),
  maxPages: z.number().int().min(1, "At least one page.").max(20, "At most 20 pages."),
  includeArchive: z.boolean().default(false),
  note: z.string().max(40).optional(),
  nested: z.object({ a: z.string() }).optional(),
});

const poll = (over: Partial<AnySourceDefinition> = {}): AnySourceDefinition =>
  defineSource({
    key: "test-poll",
    label: "Test",
    channel: "WEB",
    mode: "poll",
    ticket: "E13-31",
    reviewFirst: true,
    plan: "GROWTH",
    defaultIntervalMinutes: 60,
    built: true,
    configSchema: emptyConfigSchema,
    defaultConfig: {},
    fixtures: {},
    ...over,
  });

describe("the settings form from a source's config schema", () => {
  it("draws a field per editable property, with its kind, and leaves out what it cannot draw", () => {
    const fields = configFields(keywordsSchema);
    expect(fields.map((f) => [f.name, f.kind, f.required])).toEqual([
      ["keywords", "list", true],
      ["region", "select", false],
      ["maxPages", "number", true],
      ["includeArchive", "boolean", false],
      ["note", "text", false],
    ]);
    expect(fields.find((f) => f.name === "region")?.options).toEqual(["Lusaka", "Copperbelt"]);
    expect(fields.find((f) => f.name === "maxPages")?.label).toBe("Max pages");
  });

  it("has no fields for a source without settings", () => {
    expect(configFields(emptyConfigSchema)).toEqual([]);
  });

  it("turns the form's text back into values, keeping the stored keys it does not draw", () => {
    const fields = configFields(keywordsSchema);
    const values = configFromForm(
      fields,
      {
        keywords: "fibre\n data centre , colocation\n\n",
        region: "Lusaka",
        maxPages: " 5 ",
        includeArchive: true,
        note: "  ",
      },
      { nested: { a: "kept" }, note: "old" },
    );
    expect(values).toEqual({
      nested: { a: "kept" },
      keywords: ["fibre", "data centre", "colocation"],
      region: "Lusaka",
      maxPages: 5,
      includeArchive: true,
    });
    expect(keywordsSchema.safeParse(values).success).toBe(true);
  });

  it("names the field of a wrong value", () => {
    const fields = configFields(keywordsSchema);
    const values = configFromForm(fields, { keywords: "x", maxPages: "lots" });
    const parsed = keywordsSchema.safeParse(values);
    expect(parsed.success).toBe(false);
    const errors = configErrors(parsed.error!);
    expect(errors.keywords).toBe("Each keyword needs two letters.");
    expect(errors.maxPages).toBeTruthy();
  });

  it("shows stored values in the form: lists one per line", () => {
    const fields = configFields(keywordsSchema);
    const config = { keywords: ["fibre", "cloud"], maxPages: 3, includeArchive: true };
    expect(fields.map((f) => formValue(f, config))).toEqual(["fibre\ncloud", "", "3", true, ""]);
  });

  it("labels camelCase and kebab names in words", () => {
    expect(fieldLabel("watchedPages")).toBe("Watched pages");
    expect(fieldLabel("search-phrases")).toBe("Search phrases");
  });
});

describe("a source's status for the organisation", () => {
  const on = { enabled: true, lastStatus: "OK" };
  it("checks, in order: not built, plan, set up, off, failing, on", () => {
    expect(sourceStatus(poll({ built: false }), on, "STARTER", false)).toBe("NOT_BUILT");
    expect(sourceStatus(poll(), on, "STARTER", false)).toBe("NEEDS_UPGRADE");
    expect(sourceStatus(poll(), on, "GROWTH", false)).toBe("NOT_SET_UP");
    expect(sourceStatus(poll(), { enabled: false, lastStatus: "FAILED" }, "GROWTH", true)).toBe(
      "OFF",
    );
    expect(sourceStatus(poll(), { enabled: true, lastStatus: "FAILED" }, "GROWTH", true)).toBe(
      "FAILING",
    );
    expect(sourceStatus(poll(), on, "ENTERPRISE", true)).toBe("ON");
    expect(sourceStatus(poll({ plan: "ALL" }), on, "STARTER", true)).toBe("ON");
  });

  it("has a label for every status", () => {
    expect(Object.values(SOURCE_STATUS_LABEL)).toEqual([
      "Not built",
      "Needs plan upgrade",
      "Not set up",
      "Off",
      "Failing",
      "On",
    ]);
  });

  it("names a provider account for every channel source that needs one, and only known keys", () => {
    for (const key of Object.keys(SOURCE_PROVIDER)) expect(sourceDefinition(key)).toBeDefined();
    expect(SOURCE_PROVIDER.whatsapp).toBe("WHATSAPP");
    expect(SOURCE_PROVIDER["web-form"]).toBeUndefined();
  });
});

describe("next run", () => {
  const row = (lastRunAt: Date | null, intervalMinutes: number | null = null) => ({
    key: "test-poll",
    enabled: true,
    intervalMinutes,
    lastRunAt,
  });
  it("is the interval after the last run, or the next tick when due or never run", () => {
    const last = new Date(AT.getTime() - 20 * 60_000);
    expect(nextRunAt(poll(), row(last), "ON", AT)).toEqual(new Date(last.getTime() + 3_600_000));
    expect(nextRunAt(poll(), row(last, 15), "ON", AT)).toEqual(AT);
    expect(nextRunAt(poll(), row(null), "FAILING", AT)).toEqual(AT);
  });

  it("is none for a source that is off or not running, or a webhook", () => {
    expect(nextRunAt(poll(), row(null), "OFF", AT)).toBeNull();
    expect(nextRunAt(poll(), row(null), "NOT_SET_UP", AT)).toBeNull();
    expect(nextRunAt(poll({ mode: "webhook" }), row(null), "ON", AT)).toBeNull();
  });
});

describe("webhook setup", () => {
  const urls = {
    appUrl: "https://crm.example.zm/",
    slug: "luangwa",
    emailWebhook: "https://crm.example.zm/api/v1/webhooks/email/inbound?org=luangwa",
    smsWebhook: null,
  };
  it("gives each webhook source its callback address and steps, never a secret", () => {
    const of = (key: string) => sourceSetup(sourceDefinition(key)!, urls);
    expect(of("web-form")?.callbackUrl).toBe("https://crm.example.zm/enquiry?org=luangwa");
    expect(of("email")?.callbackUrl).toBe(urls.emailWebhook);
    expect(of("sms")?.callbackUrl).toBeNull();
    expect(of("whatsapp")?.callbackUrl).toBe(
      "https://crm.example.zm/api/v1/webhooks/leads/whatsapp?org=luangwa",
    );
    for (const def of SOURCES.filter((s) => s.mode === "webhook")) {
      const setup = sourceSetup(def, urls);
      expect(setup?.steps.length).toBeGreaterThan(0);
      expect(JSON.stringify(setup)).not.toMatch(/whsec_|secret=/i);
    }
  });

  it("is none for a scheduled or internal source", () => {
    expect(sourceSetup(poll(), urls)).toBeNull();
  });
});

describe("plan use windows", () => {
  it("start at midnight UTC of the day and the first of the month", () => {
    expect(usageWindows(new Date("2026-12-03T23:30:00.000Z"))).toEqual({
      day: new Date("2026-12-03T00:00:00.000Z"),
      month: new Date("2026-12-01T00:00:00.000Z"),
    });
  });
});

describe("the update a form or the API sends", () => {
  it("takes typed numbers and blank interval as the default", () => {
    expect(updateLeadSourceSchema.parse({ threshold: "55", intervalMinutes: "" })).toEqual({
      threshold: 55,
      intervalMinutes: null,
    });
    expect(updateLeadSourceSchema.parse({ threshold: 40, intervalMinutes: 90 })).toEqual({
      threshold: 40,
      intervalMinutes: 90,
    });
  });

  it("refuses a threshold outside 0 to 100, a word, and a too-short interval", () => {
    const bad = (input: unknown) => updateLeadSourceSchema.safeParse(input).success;
    expect(bad({ threshold: "150" })).toBe(false);
    expect(bad({ threshold: "high" })).toBe(false);
    expect(bad({ intervalMinutes: "5" })).toBe(false);
    expect(bad({ enabled: "yes" })).toBe(false);
  });
});
