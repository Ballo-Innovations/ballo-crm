// materials module - link codes (E15-09). Server-only: uses node:crypto.

import "server-only";

import { randomBytes } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** 12 random characters: hard to guess, short enough for an SMS. */
export function newLinkCode(): string {
  const bytes = randomBytes(12);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}
