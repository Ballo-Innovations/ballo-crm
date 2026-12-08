"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  CalendarRange,
  Mail,
  MessageSquareText,
  Palette,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

import { BrandStudio } from "./brand-studio";
import { EmailStudio } from "./email-studio";
import { MessageStudio } from "./message-studio";
import { PlanStudio } from "./plan-studio";
import { WhatsAppStudio } from "./whatsapp-studio";

const SECTIONS = ["email", "messages", "whatsapp", "plan", "brand"] as const;
type Section = (typeof SECTIONS)[number];

const LABEL: Record<Section, [string, LucideIcon]> = {
  email: ["Email templates", Mail],
  messages: ["SMS and WhatsApp", MessageSquareText],
  whatsapp: ["Meta approval", ShieldCheck],
  plan: ["Content plan", CalendarRange],
  brand: ["Brand kit", Palette],
};

/** The studio's sections, kept in the URL so a link or a reload lands in the same place. */
export function StudioView() {
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get("section");
  const section: Section = SECTIONS.includes(raw as Section) ? (raw as Section) : "email";
  const go = (s: Section) => router.replace(`/studio?section=${s}`, { scroll: false });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav
          aria-label="Content studio"
          className="bg-soft flex max-w-full gap-1 self-start overflow-x-auto rounded-full p-1"
        >
          {SECTIONS.map((s) => {
            const [label, Icon] = LABEL[s];
            return (
              <button
                key={s}
                type="button"
                onClick={() => go(s)}
                aria-current={section === s ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap",
                  section === s ? "bg-card shadow-sm" : "hover:bg-card/60",
                )}
              >
                <Icon className="size-4" /> {label}
              </button>
            );
          })}
        </nav>
        <p className="text-mute text-xs">Saved in this browser only</p>
      </div>
      {section === "email" ? (
        <EmailStudio />
      ) : section === "messages" ? (
        <MessageStudio />
      ) : section === "whatsapp" ? (
        <WhatsAppStudio />
      ) : section === "plan" ? (
        <PlanStudio />
      ) : (
        <BrandStudio />
      )}
    </div>
  );
}
