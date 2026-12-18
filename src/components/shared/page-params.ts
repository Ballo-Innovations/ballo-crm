/** A page's search params, as Next.js hands them to the page. */
export type PageParams = Record<string, string | string[] | undefined>;

/**
 * The page's other choices in its address, as name and value pairs, for a GET form or a link
 * that sets only its own params (`own`). A plain GET form sends only its own fields, so without
 * these, choosing dates in one card reset the other card's dates, the filter and the team
 * (page review). Every value of a repeated param is kept.
 */
export function otherParams(params: PageParams, own: readonly string[]): [string, string][] {
  return Object.entries(params).flatMap(([name, value]) =>
    own.includes(name) || value === undefined
      ? []
      : (Array.isArray(value) ? value : [value]).map((v): [string, string] => [name, v]),
  );
}

/**
 * A link to `path` that keeps the page's other choices (`keep`, from `otherParams`) and sets
 * the link's own (`set`); a value of null, undefined or "" leaves that param out. `hash` goes
 * after the query ("#funnel-h").
 */
export function hrefWith(
  path: string,
  keep: [string, string][],
  set: Record<string, string | null | undefined> = {},
  hash = "",
): string {
  const q = new URLSearchParams(keep);
  for (const [name, value] of Object.entries(set)) {
    q.delete(name);
    if (value) q.set(name, value);
  }
  const query = q.toString();
  return `${path}${query ? `?${query}` : ""}${hash}`;
}
