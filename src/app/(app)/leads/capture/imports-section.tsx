import type { SessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { listRecentImports } from "@/modules/leadimport/queries";
import { IMPORT_ACCEPT, MAX_IMPORT_BYTES } from "@/modules/leadimport/service";

import { ImportsPanel } from "./imports-panel";

/** Lead capture, Imports: drop a CSV, a PDF or a photo; Brutus reads it; the people go to Suggested. */
export async function ImportsSection({ user }: { user: SessionUser }) {
  const [recent, fmt] = await Promise.all([
    listRecentImports(user).catch(() => "error" as const),
    formatterFor(user.organisationId),
  ]);
  return (
    <ImportsPanel
      accept={IMPORT_ACCEPT}
      maxBytes={MAX_IMPORT_BYTES}
      recent={
        recent === "error"
          ? "error"
          : recent.map((r) => ({
              id: r.id,
              fileName: r.fileName,
              summary: r.summary,
              when: fmt.relative(r.when),
            }))
      }
    />
  );
}
