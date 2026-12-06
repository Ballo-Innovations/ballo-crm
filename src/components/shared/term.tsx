"use client";

import { useRef, useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useVocabulary } from "@/components/industry/industry-provider";
import { GLOSSARY, inOrganisationWords, type TermKey } from "@/modules/glossary/terms";

/**
 * A jargon word with its plain meaning: dotted underline, opens on hover, keyboard focus or tap
 * (a tooltip alone never opens on a phone). Definitions come from the glossary module.
 */
export function Term({
  k,
  children,
  className,
}: {
  k: TermKey;
  children?: React.ReactNode;
  className?: string;
}) {
  const g = GLOSSARY[k];
  const vocabulary = useVocabulary();
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = () => {
    if (closing.current) clearTimeout(closing.current);
    setOpen(true);
  };
  const hide = () => {
    closing.current = setTimeout(() => setOpen(false), 120);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((o) => !o);
          }}
          aria-label={`${typeof children === "string" ? children : g.term}: what is this?`}
          className={cn(
            "decoration-mute/60 cursor-help underline decoration-dotted underline-offset-[3px] outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-current",
            className,
          )}
        >
          {children ?? g.term}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        onMouseEnter={show}
        onMouseLeave={hide}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="w-64 text-left text-sm font-normal tracking-normal normal-case"
      >
        <p className="font-semibold">{inOrganisationWords(g.name, vocabulary)}</p>
        <p className="text-mute mt-1 leading-snug">
          {inOrganisationWords(g.definition, vocabulary)}
        </p>
      </PopoverContent>
    </Popover>
  );
}
