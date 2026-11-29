import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can, scopeFor } from "@/lib/rbac";
import { listBoard } from "@/modules/pipeline/queries";
import { parseBoardParams } from "@/modules/pipeline/service";

import { PipelineBoard } from "./pipeline-board";

export const metadata: Metadata = { title: "Pipeline" };

/**
 * Pipeline (E1-04): the open deals as a board, one column per stage. Drag a card (or focus it
 * and press the arrow keys) to move it; drop on Won or Lost to close it. Search and the owner,
 * grade and sector filters live in the URL.
 */
export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fpipeline");
  if (!can(user, "records.view")) forbidden();

  const params = parseBoardParams(await searchParams);
  const result = await listBoard(user, params).catch(() => "error" as const);

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Pipeline</h1>
      <PipelineBoard
        params={params}
        result={result}
        userId={user.id}
        editScope={scopeFor(user.role, "records.edit")}
      />
    </>
  );
}
