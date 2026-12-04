"use client";

import { useSectors } from "@/components/sectors/sectors-provider";
import { offeredSectors } from "@/modules/sectors/service";
import type { SectorKey } from "@/modules/sectors/types";

/** `<option>`s for the organisation's sectors (E12-15): those in use, plus `current` if archived. */
export function SectorOptions({ current }: { current?: SectorKey | null }) {
  const { options } = useSectors();
  return (
    <>
      {offeredSectors(options, current).map((o) => (
        <option key={o.key} value={o.key}>
          {o.name}
        </option>
      ))}
    </>
  );
}
