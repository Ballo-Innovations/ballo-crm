// language module - pure rules (E21-20): which language a person gets, how a message is looked
// up with English as the fallback, and how the organisation's own words stay on top.

import type { NavItem } from "@/lib/site";
import { DEFAULT_VOCABULARY, word } from "@/modules/industry/service";
import type { NounKey, Vocabulary } from "@/modules/industry/types";

import {
  LANGUAGE_CODES,
  type Catalogue,
  type LanguageCode,
  type LanguageOption,
  type Messages,
} from "./types";

export const DEFAULT_LANGUAGE: LanguageCode = "en";

/** A stored or submitted value as a language; anything unknown is English. */
export function parseLanguage(raw: unknown): LanguageCode {
  return LANGUAGE_CODES.find((c) => c === raw) ?? DEFAULT_LANGUAGE;
}

/** The values a message takes: "{count} unread" with `{ count: 3 }`. */
export type MessageValues = Readonly<Record<string, string | number>>;

const PLACEHOLDER = /\{(\w+)\}/g;
/** The long dash the project never uses, written by its code so this file has none. */
export const LONG_DASH = String.fromCharCode(0x2014);

/** The `{name}` markers in a message, sorted. */
export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!).sort();
}

function fill(text: string, values?: MessageValues): string {
  if (!values) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}

/**
 * The message in the person's language. `text` is the English source: with no translation (or
 * an empty one) the English is shown, so a new string never appears blank.
 */
export function translate(messages: Messages, text: string, values?: MessageValues): string {
  const found = messages[text];
  return fill(found && found.trim() ? found : text, values);
}

/** A catalogue's usable entries: blank ones are left out so they fall back to English. */
export function messagesOf(catalogue: Catalogue | undefined): Messages {
  if (!catalogue) return {};
  return Object.fromEntries(
    Object.entries(catalogue.messages).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1].trim(),
    ),
  );
}

/**
 * The languages a person may choose. English always; another language once it has a catalogue,
 * and in production only once a fluent speaker has reviewed it.
 */
export function offeredLanguages(
  catalogues: readonly Catalogue[],
  production: boolean,
): LanguageOption[] {
  const english: LanguageOption = {
    code: "en",
    name: "English",
    nativeName: "English",
    reviewed: true,
  };
  const others = catalogues
    .filter((c) => c.code !== "en" && (c.reviewed || !production))
    .map(({ code, name, nativeName, reviewed }) => ({ code, name, nativeName, reviewed }));
  return [english, ...others];
}

/** The language to show: the chosen one if it is offered here, else English. */
export function usableLanguage(
  chosen: LanguageCode,
  offered: readonly LanguageOption[],
): LanguageCode {
  return offered.some((o) => o.code === chosen) ? chosen : DEFAULT_LANGUAGE;
}

/**
 * The menu in the person's language with the organisation's own words on top. `nav` is the menu
 * in the organisation's words and `standard` the same menu in the standard words: a title the
 * organisation changed is its own and is kept as written; the rest are translated.
 */
export function translateNav(
  nav: readonly NavItem[],
  standard: readonly NavItem[],
  messages: Messages,
): NavItem[] {
  const items = new Map(standard.map((i) => [i.href, i]));
  return nav.map((item) => {
    const base = items.get(item.href);
    const tabs = new Map((base?.tabs ?? []).map((t) => [t.href, t.title]));
    return {
      ...item,
      title: base?.title === item.title ? translate(messages, item.title) : item.title,
      ...(item.tabs
        ? {
            tabs: item.tabs.map((t) => ({
              ...t,
              title: tabs.get(t.href) === t.title ? translate(messages, t.title) : t.title,
            })),
          }
        : {}),
    };
  });
}

/**
 * A record type's word inside a translated sentence: the organisation's own word as written,
 * or the standard word in the person's language.
 */
export function translatedWord(
  messages: Messages,
  v: Vocabulary,
  noun: NounKey,
  opts: { plural?: boolean; lower?: boolean } = {},
): string {
  const own = word(v, noun, opts);
  return own === word(DEFAULT_VOCABULARY, noun, opts) ? translate(messages, own) : own;
}

/**
 * What is wrong with a catalogue, for the tests and the reviewer: entries that translate no
 * known message, entries whose `{name}` markers differ from the English, and long dashes.
 */
export function catalogueProblems(catalogue: Catalogue, source: readonly string[]): string[] {
  const known = new Set(source);
  const problems: string[] = [];
  for (const [english, text] of Object.entries(catalogue.messages)) {
    if (!known.has(english)) problems.push(`"${english}" is not a message of the app`);
    if (typeof text !== "string" || !text.trim()) continue;
    if (placeholders(english).join() !== placeholders(text).join())
      problems.push(`"${english}" must keep the same {markers}`);
    if (text.includes(LONG_DASH)) problems.push(`"${english}" uses a long dash`);
  }
  return problems;
}

function textOf(catalogue: Catalogue, english: string): string {
  const all: Partial<Record<string, string>> = catalogue.messages;
  return all[english]?.trim() ?? "";
}

/** The share of the app's messages a catalogue translates, 0 to 100. */
export function coverage(catalogue: Catalogue, source: readonly string[]): number {
  if (!source.length) return 100;
  const done = source.filter((s) => textOf(catalogue, s)).length;
  return Math.round((done / source.length) * 100);
}

/** The English messages a catalogue leaves untranslated: the reviewer's to-do list. */
export function untranslated(catalogue: Catalogue, source: readonly string[]): string[] {
  return source.filter((s) => !textOf(catalogue, s));
}
