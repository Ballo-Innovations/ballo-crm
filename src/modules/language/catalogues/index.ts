import { messagesOf } from "../service";
import type { Catalogue, LanguageCode, Messages } from "../types";

import { bem } from "./bem";
import { nya } from "./nya";
import { toi } from "./toi";

/** Every language but English, which is the source and needs no catalogue. */
export const CATALOGUES: readonly Catalogue[] = [bem, nya, toi];

export function catalogueFor(code: LanguageCode): Catalogue | undefined {
  return CATALOGUES.find((c) => c.code === code);
}

/** The messages to hand the client for one language; none for English. */
export function messagesFor(code: LanguageCode): Messages {
  return messagesOf(catalogueFor(code));
}
