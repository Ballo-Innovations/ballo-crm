// leadgen module - reading Meta webhook payloads (WhatsApp, Messenger, Instagram, comments). The
// Meta sources (E13-10, E13-11, E13-13) share these small, pure readers so each source's parse
// reads Meta's own shape the same way. No database, no network.

/** The value as a plain object, or null. */
export function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

/** The value as a list (an absent or wrong value is an empty list). */
export function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** A non-empty trimmed string (a finite number becomes its string), else null. */
export function asText(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/**
 * A Meta timestamp as a date: unix seconds (WhatsApp, as a string), milliseconds (Messenger) or
 * an ISO time (comments). Null when it is missing or not a time.
 */
export function metaTime(v: unknown): Date | null {
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return metaTime(Number(v));
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    return new Date(v < 1e12 ? v * 1000 : v);
  }
  if (typeof v === "string" && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** The payload's entries, checking it is the Meta object the source reads. */
export function metaEntries(
  payload: unknown,
  objects: readonly string[],
): Record<string, unknown>[] {
  const root = asRecord(payload);
  const object = asText(root?.object);
  if (!root || !object || !objects.includes(object)) {
    throw new Error(`Expected a Meta ${objects.join(" or ")} delivery.`);
  }
  return asList(root.entry).flatMap((e) => {
    const entry = asRecord(e);
    return entry ? [entry] : [];
  });
}

/** The first email address written in a text, lower-cased; null when there is none. */
export function emailInText(text: string | null | undefined): string | null {
  const hit = text?.match(/[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/i)?.[0];
  return hit ? hit.toLowerCase() : null;
}
