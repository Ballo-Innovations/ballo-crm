// teams module - types and input schemas (E18-02).

import { z } from "zod";

const id = z.string().trim().min(1).max(64);
const optionalId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null)),
  id.nullable(),
);

export const teamInputSchema = z.object({
  id: id.optional(),
  name: z
    .string({ error: "Give the team a name." })
    .trim()
    .min(1, "Give the team a name.")
    .max(60, "Keep the name under 60 characters."),
  managerId: optionalId,
  parentTeamId: optionalId,
});
export type TeamInput = z.output<typeof teamInputSchema>;

export const memberTeamSchema = z.object({ userId: id, teamId: optionalId });

export const territoryInputSchema = z.object({
  id: id.optional(),
  name: z
    .string({ error: "Give the territory a name." })
    .trim()
    .min(1, "Give the territory a name.")
    .max(60, "Keep the name under 60 characters."),
  regions: z
    .array(z.string().trim().min(1).max(60))
    .max(30, "Up to 30 regions.")
    .default([])
    .transform((r) => [...new Set(r)]),
  sectors: z
    .array(z.string().trim().min(1).max(60))
    .max(30)
    .default([])
    .transform((s) => [...new Set(s)]),
  teamId: optionalId,
});
export type TerritoryInput = z.output<typeof territoryInputSchema>;

export const idSchema = z.object({ id });

export type TeamPerson = { id: string; name: string; role: string; active: boolean };

export type TeamRow = {
  id: string;
  name: string;
  depth: number;
  parentTeamId: string | null;
  parentName: string | null;
  managerId: string | null;
  managerName: string | null;
  members: TeamPerson[];
  territories: string[];
};

export type TerritoryRow = {
  id: string;
  name: string;
  regions: string[];
  sectors: string[];
  teamId: string | null;
  teamName: string | null;
};

export type TeamsSettings = {
  teams: TeamRow[];
  territories: TerritoryRow[];
  people: (TeamPerson & { teamId: string | null })[];
  sectors: { key: string; name: string }[];
};

/** A team as filters and pickers list it, indented by depth. */
export type TeamOption = { id: string; name: string; depth: number };
