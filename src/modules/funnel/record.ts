import "server-only";

import type { StageKey as Stage } from "@/modules/pipeline/types";

import type { TenantClient } from "@/lib/tenant-db";

/**
 * E17-02: writes the move of a deal from one stage to another. Call it with the transaction
 * client that makes the move, so the history and the deal never disagree. `fromStage` is null
 * when the deal is created.
 */
export async function recordStageChange(
  tx: Pick<TenantClient, "stageChange">,
  change: {
    opportunityId: string;
    fromStage: Stage | null;
    toStage: Stage;
    byId: string | null;
    at?: Date;
  },
): Promise<void> {
  await tx.stageChange.create({
    data: {
      opportunityId: change.opportunityId,
      fromStage: change.fromStage,
      toStage: change.toStage,
      byId: change.byId,
      ...(change.at ? { at: change.at } : {}),
    },
  });
}
