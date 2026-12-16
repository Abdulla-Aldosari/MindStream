/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ambiguousMatch, noMatch } from "./domainError";
import { MAX_NOTE_DESCRIPTION, invalid } from "./noteInput";
import { isStoredRev } from "./revision";
import { MAX_UPLOAD_PARTS, UPLOAD_PART_CHARS, UploadAction } from "./uploadStore";

/**
 * The input of the description tools (file `08` T2, T3, U-3, X3; file `11`
 * § 0.5, F6), checked on its own, before anything stored is looked at, and
 * the literal edits of `edit_note_description`. Pure functions: no state and
 * no `vscode` import. A refusal never repeats the caller's text.
 */

/** One part of a description write as the caller sent it. */
export interface DescriptionPartInput {
  id?: unknown;
  part?: unknown;
  parts?: unknown;
  text?: unknown;
  totalLength?: unknown;
  expectedRev?: unknown;
  uploadId?: unknown;
}

/** A part whose own fields are well formed. `parts`, `totalLength` and `expectedRev` are as sent (`undefined` when absent). */
export interface CleanPart {
  part: number;
  parts?: number;
  text: string;
  totalLength?: number;
  expectedRev?: number;
  uploadId?: string;
}

/** The arguments a later part may repeat (with the value of part 1) but never change (file `08` T2). */
export const OPENER_FIELDS = ["parts", "totalLength", "expectedRev"] as const;

const PARTS_FIX = `Send parts as a whole number from 1 to ${MAX_UPLOAD_PARTS}; split a longer text into fewer, larger parts or shorten it.`;

function wholeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/**
 * The checks of one part that need nothing stored (file `11` § 0.7, "the input"): `part` a whole number
 * of 1 or more; `text` a string of at most `UPLOAD_PART_CHARS` units, not empty except in a single-call
 * `replace` (file `08` X3); `uploadId` text when sent, and required on parts 2 to N (file `09` Q2);
 * on part 1, `parts` from 1 to `MAX_UPLOAD_PARTS`, `totalLength` a whole number of at most
 * `MAX_NOTE_DESCRIPTION`, and `expectedRev` required for `replace`. On a later part the opener fields
 * are only checked for their form here; the store's upload decides whether they repeat part 1.
 */
export function cleanPartInput(action: UploadAction, input: DescriptionPartInput): CleanPart {
  const { part, parts, text, totalLength, expectedRev, uploadId } = input;
  if (!wholeNumber(part) || part < 1) {
    throw invalid("part must be a whole number of 1 or more", "Send part: 1 first, then the other part numbers.");
  }
  if (uploadId !== undefined && typeof uploadId !== "string") {
    throw invalid("uploadId must be text", "Copy the uploadId exactly from the reply to part 1.");
  }
  if (part > 1 && uploadId === undefined) {
    throw invalid("parts 2 and later need the uploadId of part 1", "Send part 1 alone first, then the other parts with the uploadId from its reply.");
  }
  if (parts !== undefined && (!wholeNumber(parts) || parts < 1 || parts > MAX_UPLOAD_PARTS)) {
    throw invalid(`parts must be a whole number from 1 to ${MAX_UPLOAD_PARTS}`, PARTS_FIX);
  }
  if (part === 1 && parts === undefined) {
    throw invalid("part 1 needs parts, the number of parts of the whole text", "Send parts: 1 when the text fits one call, else the number of parts.");
  }
  if (totalLength !== undefined && (!wholeNumber(totalLength) || totalLength < 0 || totalLength > MAX_NOTE_DESCRIPTION)) {
    throw invalid(`totalLength must be a whole number from 0 to ${MAX_NOTE_DESCRIPTION}`, "Send the UTF-16 length of the whole text computed by a tool, or leave totalLength out.");
  }
  if (expectedRev !== undefined) {
    if (action !== "replace") {
      throw invalid("this tool takes no expectedRev", "Leave expectedRev out.");
    }
    if (!isStoredRev(expectedRev)) {
      throw invalid("expectedRev must be a whole number of 1 or more", "Pass the note's rev as you read it.");
    }
  }
  if (action === "replace" && part === 1 && expectedRev === undefined) {
    throw invalid("replacing the description needs expectedRev", "Pass the note's rev from get_note or from the receipt of your last write to it.");
  }
  if (typeof text !== "string") {
    throw invalid("text must be a string", "Send the text of this part as a string.");
  }
  if (text.length > UPLOAD_PART_CHARS) {
    throw invalid(
      `the text of part ${part} is ${text.length} UTF-16 units, above the limit of ${UPLOAD_PART_CHARS} per part`,
      "Split the text into more parts; parts may be smaller than the limit and of different lengths."
    );
  }
  const singleReplace = action === "replace" && part === 1 && parts === 1;
  if (text === "" && !singleReplace) {
    throw invalid("text is empty", "Send the text of this part; only a single-call replace with empty text clears the description.");
  }
  return {
    part,
    parts: parts as number | undefined,
    text,
    totalLength: totalLength as number | undefined,
    expectedRev: expectedRev as number | undefined,
    uploadId: uploadId as string | undefined,
  };
}

/** One literal change of `edit_note_description`. */
export interface DescriptionEdit {
  find: string;
  replace: string;
}

/**
 * The `edits` of `edit_note_description` (file `08` T3, T6; file `11` F6): a non-empty list of
 * `{find, replace}` objects with no other key, every `find` a non-empty string, every `replace` a
 * string, and all of their text together at most `UPLOAD_PART_CHARS` units. No cap on the count.
 */
export function cleanEdits(raw: unknown): DescriptionEdit[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw invalid("edits must be a non-empty list", "Send edits as a list of {find, replace} objects.");
  }
  let total = 0;
  const edits: DescriptionEdit[] = [];
  raw.forEach((entry: unknown, index) => {
    const n = index + 1;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw invalid(`edit ${n} is not an object`, "Send each edit as {find, replace}.");
    }
    const keys = Object.keys(entry);
    if (keys.some((key) => key !== "find" && key !== "replace")) {
      throw invalid(`edit ${n} has a field other than find and replace`, "Send each edit as {find, replace} only.");
    }
    const { find, replace } = entry as Record<string, unknown>;
    if (typeof find !== "string" || find === "") {
      throw invalid(`the find of edit ${n} must be non-empty text`, "Copy the exact passage to change from the description.");
    }
    if (typeof replace !== "string") {
      throw invalid(`the replace of edit ${n} must be text`, "Send the new text, or an empty string to delete the passage.");
    }
    total += find.length + replace.length;
    edits.push({ find, replace });
  });
  if (total > UPLOAD_PART_CHARS) {
    throw invalid(
      `the find and replace text of all edits is ${total} UTF-16 units, above the limit of ${UPLOAD_PART_CHARS} per call`,
      "Send the change in several calls, or rewrite the description with replace_note_description."
    );
  }
  return edits;
}

/** How many times `find` occurs in `text`, overlapping occurrences counted ("aa" in "aaa" is 2). `find` is not empty. */
export function countOccurrences(text: string, find: string): number {
  let count = 0;
  let at = text.indexOf(find);
  while (at !== -1) {
    count++;
    at = text.indexOf(find, at + 1);
  }
  return count;
}

/**
 * The stored text with every edit applied at once (file `08` T3): each `find` is matched literally
 * against `text` as it was before the call (no line-ending conversion, no normalization) and must
 * occur exactly once, checked in list order (`NO_MATCH {edit}`, `AMBIGUOUS_MATCH {edit, count}`);
 * two matched passages that overlap are `INVALID_INPUT`. Passages that only touch do not overlap.
 * The caller checks the length of the result.
 */
export function applyEdits(text: string, edits: readonly DescriptionEdit[]): string {
  const matches = edits.map((edit, index) => {
    const count = countOccurrences(text, edit.find);
    if (count === 0) {
      throw noMatch(index + 1);
    }
    if (count > 1) {
      throw ambiguousMatch(index + 1, count);
    }
    const start = text.indexOf(edit.find);
    return { edit: index + 1, start, end: start + edit.find.length, replace: edit.replace };
  });
  const ordered = [...matches].sort((a, b) => a.start - b.start);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].start < ordered[i - 1].end) {
      const [first, second] = [ordered[i - 1].edit, ordered[i].edit].sort((a, b) => a - b);
      throw invalid(`the passages of edits ${first} and ${second} overlap`, "Merge the two edits into one, or send passages that do not overlap.");
    }
  }
  const pieces: string[] = [];
  let from = 0;
  for (const match of ordered) {
    pieces.push(text.slice(from, match.start), match.replace);
    from = match.end;
  }
  pieces.push(text.slice(from));
  return pieces.join("");
}
