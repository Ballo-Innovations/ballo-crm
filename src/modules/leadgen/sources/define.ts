// leadgen module - helpers every source folder uses to declare itself (E13-04).

import { z } from "zod";

import type { AnySourceDefinition, LeadSourceDefinition } from "./types";

/** Settings of a source that has none yet: any object, kept as it is. */
export const emptyConfigSchema = z.looseObject({});

/** Erases the config type so the registry can hold every source in one list. */
export function defineSource<C>(def: LeadSourceDefinition<C>): AnySourceDefinition {
  return def as unknown as AnySourceDefinition;
}

/** The common shape of a source that is not built yet: it never runs. */
export function notBuilt(
  def: Omit<
    LeadSourceDefinition<Record<string, unknown>>,
    "built" | "configSchema" | "defaultConfig" | "load"
  >,
): AnySourceDefinition {
  return defineSource({
    ...def,
    built: false,
    configSchema: emptyConfigSchema,
    defaultConfig: {},
  });
}
