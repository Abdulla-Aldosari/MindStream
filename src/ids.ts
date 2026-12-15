/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { randomInt } from "crypto";
import type { MindStreamData } from "./models";

/**
 * The 32 characters of every id: digits and lower-case letters without `i`, `l`, `o` and `u`
 * (lower case only, because ids become folder names and Windows ignores case).
 */
export const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** Length of every id of a note, type or category, and of `workspaceID`. */
export const ID_LENGTH = 8;

/** Characters drawn at random; the last character of a note, type or category id is the check character. */
const RANDOM_LENGTH = ID_LENGTH - 1;

/** A uniform random integer from 0 to 31 (one alphabet position). */
export type RandomSymbol = () => number;

const randomSymbol: RandomSymbol = () => randomInt(ID_ALPHABET.length);

/** Multiplies by x in GF(32) with the polynomial x^5 + x^2 + 1. */
function mulX(v: number): number {
  return ((v << 1) & 31) ^ (v & 16 ? 5 : 0);
}

/**
 * The check character of the first seven characters of an id. It catches every change of one
 * character and every exchange of two different characters, at any positions, the check included.
 * Throws when `first7` is not seven alphabet characters.
 */
export function checkCharacter(first7: string): string {
  if (first7.length !== RANDOM_LENGTH) {
    throw new Error(`An id check needs ${RANDOM_LENGTH} characters, got ${first7.length}.`);
  }
  let acc = 0;
  for (const ch of first7) {
    const d = ID_ALPHABET.indexOf(ch);
    if (d < 0) {
      throw new Error(`An id check needs alphabet characters, got ${JSON.stringify(ch)}.`);
    }
    acc = mulX(acc ^ d);
  }
  return ID_ALPHABET[acc];
}

/** The first seven characters followed by their check character. */
export function withCheckCharacter(first7: string): string {
  return `${first7}${checkCharacter(first7)}`;
}

/** Why a value is not a well-formed id, in the order the checks run; `undefined` when it is one. */
export type IdFault = "alphabet" | "length" | "check";

/**
 * The first fault of a note, type or category id, checked as written (no case folding): a character
 * outside the alphabet, then a length other than 8, then a failed check character.
 */
export function idFault(id: string): IdFault | undefined {
  for (const ch of id) {
    if (!ID_ALPHABET.includes(ch)) {
      return "alphabet";
    }
  }
  if (id.length !== ID_LENGTH) {
    return "length";
  }
  return checkCharacter(id.slice(0, RANDOM_LENGTH)) === id[RANDOM_LENGTH] ? undefined : "check";
}

/**
 * The id a caller sent, with ASCII `A`–`Z` lowered to `a`–`z` and nothing else changed: no trimming,
 * no mapping of look-alike characters, no removal of quotes. Stored ids are never folded.
 */
export function foldIdCase(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
}

function drawSymbols(count: number, random: RandomSymbol): string {
  let out = "";
  for (let i = 0; i < count; i++) {
    out += ID_ALPHABET[random()];
  }
  return out;
}

/**
 * A new id of a note, type or category: seven random characters and the check character. It is
 * drawn again while `taken` holds it, so pass every id of the same kind that is in use or still
 * referenced (see `takenNoteIds`, `takenTypeIds`, `takenCategoryIds`) and the ids drawn earlier in
 * the same batch. The new id is not added to `taken`.
 */
export function newId(taken: ReadonlySet<string>, random: RandomSymbol = randomSymbol): string {
  for (;;) {
    const id = withCheckCharacter(drawSymbols(RANDOM_LENGTH, random));
    if (!taken.has(id)) {
      return id;
    }
  }
}

/** A batch of `count` new ids of one kind, distinct from `taken` and from each other. */
export function newIds(count: number, taken: ReadonlySet<string>, random: RandomSymbol = randomSymbol): string[] {
  const used = new Set(taken);
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = newId(used, random);
    used.add(id);
    ids.push(id);
  }
  return ids;
}

/** A new `workspaceID`: eight random characters, with no check character. */
export function newWorkspaceId(random: RandomSymbol = randomSymbol): string {
  return drawSymbols(ID_LENGTH, random);
}

type IdSources = Partial<Pick<MindStreamData, "items" | "types" | "categories">>;

function strings(values: unknown[]): Set<string> {
  return new Set(values.filter((v): v is string => typeof v === "string"));
}

/** Every note id, archived notes included. */
export function takenNoteIds(data: IdSources): Set<string> {
  return strings((data.items ?? []).map((it) => it.id));
}

/** Every type id, every `typeId` a note still carries, and every category's `defaultTypeId`. */
export function takenTypeIds(data: IdSources): Set<string> {
  return strings([...(data.types ?? []).map((t) => t.id), ...(data.items ?? []).map((it) => it.typeId), ...(data.categories ?? []).map((c) => c.defaultTypeId)]);
}

/** Every category id and every `categoryId` a note still carries. */
export function takenCategoryIds(data: IdSources): Set<string> {
  return strings([...(data.categories ?? []).map((c) => c.id), ...(data.items ?? []).map((it) => it.categoryId)]);
}
