import Link from "next/link";
import { FileUp, QrCode, Sparkles, type LucideIcon } from "lucide-react";

import type { SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";

import { AddOneLead } from "./add-one";
import { FormsSection } from "./forms-section";
import { formsView } from "./load";

export const CAPTURE_SECTIONS = ["forms", "imports", "prospector"] as const;
export type CaptureSection = (typeof CAPTURE_SECTIONS)[number];

const LABEL: Record<CaptureSection, [string, LucideIcon]> = {
  forms: ["Forms and QR codes", QrCode],
  imports: ["Imports", FileUp],
  prospector: ["AI prospector", Sparkles],
};

/** The sections this person may use: forms are set up by admins; anyone who adds leads imports. */
export function captureSections(user: SessionUser): CaptureSection[] {
  return CAPTURE_SECTIONS.filter((s) => s !== "forms" || can(user, "admin.manage"));
}

/**
 * Leads, Lead capture: where leads are brought in. Forms and QR codes (moved from Settings),
 * imports of files and photos, and the AI prospector. What they find waits in Suggested.
 */
export async function CaptureView({
  user,
  section,
  imports,
  prospector,
}: {
  user: SessionUser;
  section: CaptureSection;
  imports: React.ReactNode;
  prospector: React.ReactNode;
}) {
  const sections = captureSections(user);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav
          aria-label="Lead capture"
          className="bg-soft flex max-w-full shrink-0 gap-1 self-start overflow-x-auto rounded-full p-1"
        >
          {sections.map((s) => {
            const [label, Icon] = LABEL[s];
            return (
              <Link
                key={s}
                href={`/leads?view=capture&section=${s}`}
                aria-current={section === s ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap",
                  section === s ? "bg-card shadow-sm" : "hover:bg-card/60",
                )}
              >
                <Icon className="size-4" /> {label}
              </Link>
            );
          })}
        </nav>
        {can(user, "records.edit") && <AddOneLead />}
      </div>
      {section === "forms" ? (
        <FormsSection view={await formsView(user).catch(() => "error" as const)} />
      ) : section === "imports" ? (
        imports
      ) : (
        prospector
      )}
    </div>
  );
}
