"use client";

import { useSearchParams } from "next/navigation";

import { TASK_SCOPE_TITLE } from "@/modules/tasks/types";

/**
 * The page's name while it loads or after it failed: "My tasks", or "Everyone's tasks" when the
 * address asks for everyone's (`?scope=team`), so the heading never changes under the reader.
 */
export function TasksHeading() {
  const scope = useSearchParams().get("scope") === "team" ? "team" : "mine";
  return <h1 className="text-[26px] font-bold tracking-tight">{TASK_SCOPE_TITLE[scope]}</h1>;
}
