"use client";

import { createContext, useCallback, useContext, useEffect } from "react";

import { useVocabulary } from "@/components/industry/industry-provider";
import { translate, translatedWord, type MessageValues } from "@/modules/language/service";
import type { LanguageView } from "@/modules/language/types";
import type { NounKey } from "@/modules/industry/types";

const ENGLISH: LanguageView = { code: "en", htmlLang: "en", messages: {}, languages: [] };

const LanguageContext = createContext<LanguageView>(ENGLISH);

/**
 * The signed-in person's interface language (E21-20), loaded once in the app layout. Outside it
 * (the kit page, public pages) everything is English.
 */
export function LanguageProvider({
  view,
  children,
}: {
  view: LanguageView;
  children: React.ReactNode;
}) {
  // Screen readers and the browser's own tools follow the page's language.
  useEffect(() => {
    const before = document.documentElement.lang;
    document.documentElement.lang = view.htmlLang;
    return () => {
      document.documentElement.lang = before;
    };
  }, [view.htmlLang]);
  return <LanguageContext.Provider value={view}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageView {
  return useContext(LanguageContext);
}

/** `t("Save")`: the message in the person's language, or the English given when there is none. */
export function useT(): (text: string, values?: MessageValues) => string {
  const { messages } = useContext(LanguageContext);
  return useCallback(
    (text: string, values?: MessageValues) => translate(messages, text, values),
    [messages],
  );
}

/** The organisation's own word as written, or the standard word in the person's language. */
export function useTranslatedWord(): (
  noun: NounKey,
  opts?: { plural?: boolean; lower?: boolean },
) => string {
  const { messages } = useContext(LanguageContext);
  const vocabulary = useVocabulary();
  return (noun, opts) => translatedWord(messages, vocabulary, noun, opts);
}

/** A translated piece of text, for components that are not client components themselves. */
export function Translated({ text }: { text: string }) {
  return <>{useT()(text)}</>;
}
