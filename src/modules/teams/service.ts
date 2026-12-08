// teams module - teams, reporting lines and territories (E18-02). Pure functions only: the team
// tree, a manager's reporting line and the checks that keep the tree a tree.

export type TeamNode = {
  id: string;
  name: string;
  parentTeamId: string | null;
  managerId: string | null;
};

/** The given teams and every team nested below them, at any depth. Safe on a corrupt loop. */
export function teamSubtree(teams: readonly TeamNode[], rootIds: readonly string[]): Set<string> {
  const children = new Map<string, string[]>();
  for (const t of teams) {
    if (!t.parentTeamId) continue;
    children.set(t.parentTeamId, [...(children.get(t.parentTeamId) ?? []), t.id]);
  }
  const seen = new Set<string>();
  const queue = [...rootIds];
  while (queue.length) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(children.get(id) ?? []));
  }
  return seen;
}

/**
 * The people whose records a manager may see and edit: themselves, the members of the teams they
 * manage and of every team nested below, and those nested teams' managers. Null when they manage
 * no team, which leaves them unbounded (an organisation with no teams works as before E18-02).
 */
export function reportIdsFor(
  managerId: string,
  teams: readonly TeamNode[],
  members: readonly { userId: string; teamId: string | null }[],
): string[] | null {
  const managed = teams.filter((t) => t.managerId === managerId).map((t) => t.id);
  if (!managed.length) return null;
  const subtree = teamSubtree(teams, managed);
  const ids = new Set<string>([managerId]);
  for (const m of members) if (m.teamId && subtree.has(m.teamId)) ids.add(m.userId);
  for (const t of teams) if (subtree.has(t.id) && t.managerId) ids.add(t.managerId);
  return [...ids];
}

/** Whether putting `teamId` under `parentId` would make a team its own ancestor. */
export function wouldCreateCycle(
  teams: readonly TeamNode[],
  teamId: string,
  parentId: string | null,
): boolean {
  if (!parentId) return false;
  return teamSubtree(teams, [teamId]).has(parentId);
}

/** Teams in tree order (parents first, then children, by name), each with its depth. */
export function planTeamTree<T extends TeamNode>(teams: readonly T[]): (T & { depth: number })[] {
  const ids = new Set(teams.map((t) => t.id));
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  const out: (T & { depth: number })[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    const level = teams
      .filter((t) =>
        parent === null ? !t.parentTeamId || !ids.has(t.parentTeamId) : t.parentTeamId === parent,
      )
      .sort(byName);
    for (const t of level) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push({ ...t, depth });
      walk(t.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export type TerritoryRule = {
  id: string;
  name: string;
  regions: string[];
  sectors: string[];
  teamId: string | null;
};

const norm = (s: string) => s.trim().toLowerCase();

/**
 * The territory a new lead falls in (E18-02 assignment rule): one worked by a team whose every
 * named criterion fits the lead (its regions include the lead's region, its sectors the lead's
 * sector), the one fitting on the most criteria first, then by name. Null when none fits.
 */
export function matchTerritory<T extends TerritoryRule>(
  territories: readonly T[],
  lead: { region: string | null; sector: string | null },
): T | null {
  const region = lead.region ? norm(lead.region) : null;
  const scored = territories
    .filter((t) => t.teamId)
    .map((t) => {
      const regionOk =
        !t.regions.length || (region !== null && t.regions.some((r) => norm(r) === region));
      const sectorOk =
        !t.sectors.length || (lead.sector !== null && t.sectors.includes(lead.sector));
      const hits = (t.regions.length ? 1 : 0) + (t.sectors.length ? 1 : 0);
      return { t, ok: regionOk && sectorOk && hits > 0, hits };
    })
    .filter((x) => x.ok)
    .sort((a, b) => b.hits - a.hits || a.t.name.localeCompare(b.t.name));
  return scored[0]?.t ?? null;
}

/** Round robin by load: the candidate with the fewest open leads, ties by id so it is stable. */
export function pickLeastLoaded(
  candidates: readonly string[],
  openLeads: ReadonlyMap<string, number>,
): string | null {
  const sorted = [...candidates].sort(
    (a, b) => (openLeads.get(a) ?? 0) - (openLeads.get(b) ?? 0) || a.localeCompare(b),
  );
  return sorted[0] ?? null;
}
