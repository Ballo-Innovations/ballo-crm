"use client";

import { createContext, useContext, useMemo } from "react";

import { sectorName, sectorNames } from "@/modules/sectors/service";
import { DEFAULT_SECTORS, type SectorKey, type SectorOption } from "@/modules/sectors/types";

type Sectors = { options: readonly SectorOption[]; names: ReadonlyMap<SectorKey, string> };

const fallback: Sectors = { options: DEFAULT_SECTORS, names: sectorNames(DEFAULT_SECTORS) };

/**
 * The signed-in organisation's sectors (E12-15) for client components: its list, in its order,
 * with archived ones marked. Loaded once in the app layout. Outside the provider (the kit page,
 * tests) the standard list applies.
 */
const SectorsContext = createContext<Sectors>(fallback);

export function SectorsProvider({
  sectors,
  children,
}: {
  sectors: readonly SectorOption[];
  children: React.ReactNode;
}) {
  const value = useMemo(() => ({ options: sectors, names: sectorNames(sectors) }), [sectors]);
  return <SectorsContext.Provider value={value}>{children}</SectorsContext.Provider>;
}

export function useSectors(): Sectors {
  return useContext(SectorsContext);
}

/** A record's sector as the organisation names it; `empty` when it has none. */
export function SectorName({ sector, empty = "-" }: { sector: SectorKey | null; empty?: string }) {
  const { names } = useSectors();
  return <>{sector ? sectorName(names, sector) : empty}</>;
}
