// leadbot module - forms and views (E13-16, E16-04).

import { z } from "zod";

import { BOT_MODES, BOT_SOURCES, GREETING_MAX, type BotMode, type SourceStats } from "./service";

const SOURCE_KEYS = BOT_SOURCES.map((s) => s.key) as [string, ...string[]];

export const botSettingsInputSchema = z.object({
  sourceKey: z.enum(SOURCE_KEYS, { error: "Pick a source." }),
  mode: z.enum(BOT_MODES, { error: "Pick what the bot does." }),
  greeting: z
    .string()
    .trim()
    .max(GREETING_MAX, `Keep the first reply under ${GREETING_MAX} characters.`)
    .optional()
    .default("")
    .refine((g) => !/\{(?!organisation\})[^}]*\}/.test(g), {
      message: "Only {organisation} can be used as a placeholder.",
    }),
});
export type BotSettingsInput = z.input<typeof botSettingsInputSchema>;

export const killSwitchSchema = z.object({ off: z.boolean() });

export type BotSourceRow = {
  sourceKey: string;
  label: string;
  mode: BotMode;
  greeting: string;
  /** The source itself is switched on, so messages reach the bot. */
  sourceOn: boolean;
};

export type BotAdminView = {
  /** The organisation's kill switch. */
  agentOff: boolean;
  /** The organisation's name, to show the default first reply filled in. */
  organisation: string;
  defaultGreeting: string;
  sources: BotSourceRow[];
  stats: SourceStats[];
  /** Since when the counts are taken, ISO. */
  statsSince: string;
};
