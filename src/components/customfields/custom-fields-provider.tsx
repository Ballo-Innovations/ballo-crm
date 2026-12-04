"use client";

import { createContext, useContext } from "react";
import type { CustomFieldEntity } from "@prisma/client";

import type { FieldDef } from "@/modules/customfields/types";

/**
 * The organisation's active custom fields (E18-03) for the forms, drawers and lists. Loaded once
 * in the app layout and refreshed when an admin changes them. Outside the provider: none.
 */
const CustomFieldsContext = createContext<readonly FieldDef[]>([]);

export function CustomFieldsProvider({
  defs,
  children,
}: {
  defs: readonly FieldDef[];
  children: React.ReactNode;
}) {
  return <CustomFieldsContext.Provider value={defs}>{children}</CustomFieldsContext.Provider>;
}

/** The active fields of one record type, in their order. */
export function useCustomFields(entity: CustomFieldEntity): FieldDef[] {
  return useContext(CustomFieldsContext).filter((d) => d.entity === entity && d.active);
}
