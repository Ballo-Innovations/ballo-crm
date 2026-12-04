// leadgen module - the settings form of a lead source, built from its zod config schema (E13-09).
// Pure and client-safe: the Lead sources page draws the fields, the update mutation turns the
// submitted strings back into values and checks them with the same schema.

import { z } from "zod";

/** One input on a source's settings form. */
export type ConfigField = {
  name: string;
  label: string;
  /** text and number are one line; list is one value per line; select picks one of `options`. */
  kind: "text" | "number" | "boolean" | "list" | "select";
  required: boolean;
  description: string | null;
  options: string[];
};

/** What the form sends: each field's text, or a checkbox's state. */
export type ConfigFormValues = Record<string, string | boolean>;

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  items?: JsonSchema;
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

/** "watchedPages" -> "Watched pages". */
export function fieldLabel(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

function typeOf(s: JsonSchema): string | undefined {
  return Array.isArray(s.type) ? s.type.find((t) => t !== "null") : s.type;
}

function fieldKind(s: JsonSchema): ConfigField["kind"] | null {
  if (Array.isArray(s.enum) && s.enum.every((v) => typeof v === "string")) return "select";
  switch (typeOf(s)) {
    case "string":
      return "text";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "array": {
      const item = s.items ?? {};
      const t = typeOf(item);
      return t === "string" || t === "number" || t === "integer" ? "list" : null;
    }
    default:
      return null;
  }
}

/**
 * The form fields of a config schema: one per top-level property the form can edit (text,
 * number, yes or no, a list of words or a choice). A property of another shape is left out, so
 * the form never sends a value it cannot draw. A schema JSON Schema cannot describe has none.
 */
export function configFields(schema: z.ZodType): ConfigField[] {
  let json: JsonSchema;
  try {
    json = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }) as JsonSchema;
  } catch {
    return [];
  }
  const required = new Set(json.required ?? []);
  return Object.entries(json.properties ?? {}).flatMap(([name, s]) => {
    const kind = fieldKind(s);
    if (!kind) return [];
    return [
      {
        name,
        label: s.title ?? fieldLabel(name),
        kind,
        required: required.has(name),
        description: s.description ?? null,
        options: kind === "select" ? (s.enum as string[]) : [],
      },
    ];
  });
}

/** A stored value as the form shows it: lists one per line. */
export function formValue(field: ConfigField, config: unknown): string | boolean {
  const v =
    config && typeof config === "object" ? (config as Record<string, unknown>)[field.name] : null;
  if (field.kind === "boolean") return v === true;
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(String).join("\n");
  return String(v);
}

/**
 * The submitted form as config values, kept beside the stored config's other keys: text
 * trimmed (empty is left out), numbers as numbers (a word stays a word, so the schema names the
 * field), lists split by line or comma, a checkbox as true or false.
 */
export function configFromForm(
  fields: readonly ConfigField[],
  values: ConfigFormValues,
  current: unknown = {},
): Record<string, unknown> {
  const out: Record<string, unknown> =
    current && typeof current === "object" && !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
  for (const f of fields) {
    const raw = values[f.name];
    delete out[f.name];
    if (f.kind === "boolean") {
      out[f.name] = raw === true || raw === "true" || raw === "on";
      continue;
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) continue;
    if (f.kind === "number") {
      const n = Number(text);
      out[f.name] = Number.isFinite(n) ? n : text;
    } else if (f.kind === "list") {
      out[f.name] = text
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      out[f.name] = text;
    }
  }
  return out;
}

/** Zod issues on the config as field errors, keyed by the field's name ("keywords"). */
export function configErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? String(issue.path[0]) : "_form";
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}
