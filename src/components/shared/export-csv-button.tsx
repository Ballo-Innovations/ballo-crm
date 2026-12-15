import { Download } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * "Export CSV" for a list: a plain download link to /api/v1/export/<entity>.csv carrying the
 * list's current query, so the file holds what the screen shows (all pages). Styled as the
 * kit's tertiary pill at filter-bar height.
 */
export function ExportCsvButton({
  entity,
  query,
  className,
  iconOnly = false,
}: {
  entity: "leads" | "accounts" | "opportunities";
  /** The list's filters as URL params (page and size are left out of the export). */
  query: Record<string, string>;
  className?: string;
  /** Just the icon, named on hover (one-row toolbars). */
  iconOnly?: boolean;
}) {
  const filters = Object.fromEntries(
    Object.entries(query).filter(([k]) => k !== "page" && k !== "pageSize" && k !== "open"),
  );
  const qs = new URLSearchParams(filters).toString();
  return (
    <a
      href={`/api/v1/export/${entity}.csv${qs ? `?${qs}` : ""}`}
      download
      aria-label={iconOnly ? "Export CSV" : undefined}
      title={iconOnly ? "Export CSV" : undefined}
      className={cn(
        "bg-soft hover:bg-line inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full text-sm font-semibold whitespace-nowrap transition-colors",
        iconOnly ? "w-10 justify-center" : "px-4",
        className,
      )}
    >
      <Download aria-hidden className="size-4" />
      {!iconOnly && "Export CSV"}
    </a>
  );
}
