/** Pure helpers for global search (E8-06). */

/** The query to search with, or null when it is too short to be useful. */
export function searchTerm(raw: string): string | null {
  const q = raw.trim().replace(/\s+/g, " ").slice(0, 80);
  return q.length >= 2 ? q : null;
}

/** Two letters for the result's avatar. */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}
