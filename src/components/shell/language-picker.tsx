"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Languages, Loader2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useLanguage, useT } from "@/components/language/language-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setMyLanguageAction } from "@/modules/language/actions";
import { translate } from "@/modules/language/service";
import type { LanguageCode } from "@/modules/language/types";

/**
 * The person's interface language (E21-20), in the sidebar beside Sign out. Hidden where only
 * English is offered. A translation no fluent speaker has reviewed yet says so.
 */
export function LanguagePicker() {
  const { code, languages } = useLanguage();
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  if (languages.length < 2) return null;

  function choose(next: LanguageCode) {
    if (next === code || pending) return;
    start(async () => {
      const res = await setMyLanguageAction(next);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      // Said in English here: the new language's own words arrive with the refreshed page.
      notify.success(translate({}, "Your language was changed."));
      router.refresh();
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("Language")}
        title={t("Language")}
        data-testid="language-picker"
        className="hover:bg-soft grid size-9 shrink-0 place-items-center rounded-full transition-colors"
      >
        {pending ? <Loader2 className="size-4 animate-spin" /> : <Languages className="size-4" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="min-w-[240px]">
        <DropdownMenuLabel>{t("Language")}</DropdownMenuLabel>
        {languages.map((l) => (
          <DropdownMenuItem
            key={l.code}
            lang={l.code === "nya" ? "ny" : l.code}
            aria-current={l.code === code ? "true" : undefined}
            onSelect={() => choose(l.code)}
            className="flex items-start gap-2.5"
          >
            <span className="grid size-4 shrink-0 place-items-center pt-0.5">
              {l.code === code && <Check className="size-4" />}
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-sm font-medium">
                {l.nativeName}
                {l.nativeName !== l.name && <span className="text-mute"> ({l.name})</span>}
              </span>
              {!l.reviewed && (
                <span className="text-mute block text-xs">
                  {t("Draft translation, awaiting review")}
                </span>
              )}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
