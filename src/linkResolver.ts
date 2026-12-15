/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as path from "path";
import { MindStreamLink, MindStreamLinkAnchor, MindStreamLinkState } from "./models";

/** Maximum number of range lines stored in an anchor. */
export const MAX_ANCHOR_LINES = 5;
export const MAX_LINE_CHARS = 200;
export const LINK_STATES: readonly MindStreamLinkState[] = ["ok", "changed", "missing"];

export type LinkOutcome = "ok" | "moved" | "changed" | "missing";

export interface ResolvedLink {
  link: MindStreamLink;
  outcome: LinkOutcome;
}

/** One text change in pre-change, 0-based line coordinates. */
export interface LineEdit {
  startLine: number;
  endLine: number;
  /** Number of line breaks in the inserted text. */
  addedLines: number;
}

/** Trims and caps a line so anchors stay small and indentation-insensitive. */
export function normalizeLine(text: string): string {
  return text.trim().slice(0, MAX_LINE_CHARS);
}

/** Returns the workspace-relative posix path, or undefined when the file is outside the workspace. */
export function toRelativePath(root: string, fsPath: string): string | undefined {
  const rel = path.relative(root, fsPath);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return undefined;
  }
  return rel.split(path.sep).join("/");
}

/** Normalizes every line of a file once, so several links in the same file share the work. */
export function normalizeLines(lines: string[]): string[] {
  return lines.map(normalizeLine);
}

function lineAt(norm: string[], index: number): string {
  return index >= 0 && index < norm.length ? norm[index] : "";
}

function createAnchor(norm: string[], lineStart: number, lineEnd: number): MindStreamLinkAnchor {
  const startIndex = lineStart - 1;
  const length = lineEnd - lineStart + 1;
  const text: string[] = [];
  for (let i = 0; i < Math.min(length, MAX_ANCHOR_LINES); i++) {
    text.push(lineAt(norm, startIndex + i));
  }
  const anchor: MindStreamLinkAnchor = { text, before: lineAt(norm, startIndex - 1), after: lineAt(norm, lineEnd) };
  // The head lines cannot tell where a long range stops, so its tail is stored too.
  if (length > MAX_ANCHOR_LINES) {
    anchor.endText = [];
    for (let i = MAX_ANCHOR_LINES; i > 0; i--) {
      anchor.endText.push(lineAt(norm, lineEnd - i));
    }
  }
  return anchor;
}

/**
 * True for a workspace-relative path with `/` separators that cannot point
 * outside the workspace: no drive, no leading `/`, no `\`, no `..`, and no
 * empty segment.
 */
export function isSafeRelativePath(filePath: unknown): filePath is string {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\\") || filePath.startsWith("/") || /^[a-zA-Z]:/.test(filePath)) {
    return false;
  }
  return !filePath.split("/").some((segment) => segment === ".." || segment === "");
}

/** Context key that is true while the active editor's selection covers more than one line. */
export const MULTI_LINE_SELECTION_CONTEXT_KEY = "mindstream.multiLineSelection";

/**
 * The 1-based lines a selection covers. `startLine` and `endLine` are 0-based
 * (as in VS Code); `endCharacter` is the column of the selection end. A
 * selection that ends at column 0 of a later line does not include that line.
 */
export function selectedLineRange(startLine: number, endLine: number, endCharacter: number, isEmpty: boolean): { lineStart: number; lineEnd: number } {
  const lineStart = startLine + 1;
  const lineEnd = isEmpty ? lineStart : endLine + (endCharacter === 0 && endLine > startLine ? 0 : 1);
  return { lineStart, lineEnd };
}

/**
 * Builds a link for a 1-based line range of a file. Returns undefined when the
 * file is outside the workspace or the range is invalid.
 */
export function buildLink(root: string, fsPath: string, lines: string[], lineStart: number, lineEnd: number): MindStreamLink | undefined {
  const filePath = toRelativePath(root, fsPath);
  return filePath ? buildLinkAt(filePath, lines, lineStart, lineEnd) : undefined;
}

/**
 * Builds a link for a 1-based line range of a file given by its
 * workspace-relative path. A range that runs past the end of the file is cut
 * to the last line. Returns undefined when the range is invalid.
 */
export function buildLinkAt(filePath: string, lines: string[], lineStart: number, lineEnd: number): MindStreamLink | undefined {
  if (!Number.isInteger(lineStart) || !Number.isInteger(lineEnd) || lineStart < 1 || lineEnd < lineStart) {
    return undefined;
  }
  const end = Math.min(lineEnd, Math.max(lines.length, lineStart));
  const link: MindStreamLink = { filePath, lineStart, anchor: createAnchor(normalizeLines(lines), lineStart, end), state: "ok" };
  if (end > lineStart) {
    link.lineEnd = end;
  }
  return link;
}

function rangeLength(link: MindStreamLink): number {
  return (link.lineEnd ?? link.lineStart) - link.lineStart + 1;
}

/**
 * The length the anchored code had when the anchor was made. A short range
 * (fewer than `MAX_ANCHOR_LINES` anchor lines and no tail) stored all of its
 * lines, so its length is the anchor's, even after a live shift grew or shrank
 * the link. Otherwise the link's own length is the best guess (a long range is
 * re-measured from its tail anyway; a 5-line anchor without a tail may come
 * from a longer range saved by an older version).
 */
function anchoredLength(link: MindStreamLink, anchor: MindStreamLinkAnchor): number {
  return !anchor.endText && anchor.text.length < MAX_ANCHOR_LINES ? anchor.text.length : rangeLength(link);
}

function linkAt(filePath: string, norm: string[], index: number, length: number): MindStreamLink {
  const lineStart = index + 1;
  const lineEnd = lineStart + length - 1;
  const link: MindStreamLink = { filePath, lineStart, anchor: createAnchor(norm, lineStart, lineEnd), state: "ok" };
  if (length > 1) {
    link.lineEnd = lineEnd;
  }
  return link;
}

function matchesText(norm: string[], index: number, expected: string[]): boolean {
  if (index < 0 || index + expected.length > norm.length) {
    return false;
  }
  return expected.every((text, i) => norm[index + i] === text);
}

/**
 * A range of `length` lines starting at `index` fits the anchor when its head
 * matches and, for long ranges, its tail matches too. Returns the number of
 * matching context lines (0-2), or -1 when it does not fit.
 */
function fitScore(norm: string[], index: number, length: number, anchor: MindStreamLinkAnchor, blank: boolean): number {
  if (!matchesText(norm, index, anchor.text)) {
    return -1;
  }
  if (anchor.endText && !matchesText(norm, index + length - anchor.endText.length, anchor.endText)) {
    return -1;
  }
  const score = (lineAt(norm, index - 1) === anchor.before ? 1 : 0) + (lineAt(norm, index + length) === anchor.after ? 1 : 0);
  // A blank-only anchor says nothing by itself, so it also needs matching context.
  return blank && score < 1 ? -1 : score;
}

interface Candidate {
  index: number;
  length: number;
  score: number;
  distance: number;
}

function isBetter(a: Candidate, b: Candidate | undefined): boolean {
  return !b || a.score > b.score || (a.score === b.score && a.distance < b.distance);
}

/**
 * Range lengths worth testing at `index` (the head already matches there).
 * Short ranges (no stored tail) try their length and the recorded one
 * (`anchored`, see `anchoredLength`). Long ranges try every length whose tail
 * matches, found by one scan for the tail text.
 */
function candidateLengths(norm: string[], index: number, length: number, anchored: number, anchor: MindStreamLinkAnchor): number[] {
  const tail = anchor.endText;
  if (!tail) {
    return anchored === length ? [length] : [length, anchored];
  }
  const lengths: number[] = [];
  for (let end = index + Math.max(anchor.text.length, tail.length); end <= norm.length; end++) {
    if (matchesText(norm, end - tail.length, tail)) {
      lengths.push(end - index);
    }
  }
  return lengths;
}

/**
 * Re-finds a link inside the current file content (`null` = file not found).
 * 1. The recorded range still fits: nothing changes.
 * 2. The same code exists elsewhere, or the range grew/shrank (its tail moved):
 *    the link follows it (best context, then nearest), updating `lineEnd` too.
 * 3. Otherwise the link keeps its position and is flagged `changed`.
 * `normalized` lets callers that resolve several links of one file normalize it once.
 */
export function resolveLink(link: MindStreamLink, lines: string[] | null, normalized?: string[]): ResolvedLink {
  if (lines === null) {
    return { link: { ...link, state: "missing" }, outcome: "missing" };
  }
  const anchor = link.anchor;
  if (!anchor || anchor.text.length === 0) {
    return { link: { ...link, state: "ok" }, outcome: "ok" };
  }
  const norm = normalized ?? normalizeLines(lines);
  const blank = anchor.text.every((t) => t === "") && (anchor.endText ?? []).every((t) => t === "");
  const originalIndex = link.lineStart - 1;
  const length = rangeLength(link);
  const anchored = anchoredLength(link, anchor);

  const current = fitScore(norm, originalIndex, length, anchor, blank);
  // A live shift may have left the end of a short range wrong (an edit inside it
  // that was undone in one step). The recorded length wins only when its context
  // fits better, so a range the user grew on purpose keeps its new end.
  if (anchored !== length && fitScore(norm, originalIndex, anchored, anchor, blank) > current) {
    return { link: linkAt(link.filePath, norm, originalIndex, anchored), outcome: "moved" };
  }
  if (current >= 0) {
    return { link: { ...link, state: "ok" }, outcome: "ok" };
  }

  let best: Candidate | undefined;
  for (let index = 0; index + anchor.text.length <= norm.length; index++) {
    if (!matchesText(norm, index, anchor.text)) {
      continue;
    }
    for (const len of candidateLengths(norm, index, length, anchored, anchor)) {
      const score = fitScore(norm, index, len, anchor, blank);
      if (score < 0 || (index === originalIndex && len === length)) {
        continue;
      }
      const candidate = { index, length: len, score, distance: Math.abs(index - originalIndex) + Math.abs(len - length) };
      if (isBetter(candidate, best)) {
        best = candidate;
      }
    }
  }
  if (best) {
    return { link: linkAt(link.filePath, norm, best.index, best.length), outcome: "moved" };
  }
  return { link: { ...link, state: "changed" }, outcome: "changed" };
}

/**
 * Live tracking while a document is edited (all lines 0-based, pre-change):
 * - an edit entirely above the range moves the whole range;
 * - an edit entirely inside the range (after its first line) only moves its end;
 * - an edit touching the first line, crossing the range end, or covering it
 *   is left to `resolveLink`, which re-finds the code from its anchor.
 * Edits below the range never matter.
 */
export function shiftLinkForEdits(link: MindStreamLink, edits: LineEdit[]): MindStreamLink {
  const first = link.lineStart - 1;
  const last = (link.lineEnd ?? link.lineStart) - 1;
  let startDelta = 0;
  let endDelta = 0;
  for (const edit of edits) {
    const delta = edit.addedLines - (edit.endLine - edit.startLine);
    if (edit.endLine < first) {
      startDelta += delta;
      endDelta += delta;
    } else if (edit.startLine > first && edit.endLine <= last) {
      endDelta += delta;
    }
  }
  if (startDelta === 0 && endDelta === 0) {
    return link;
  }
  const lineStart = Math.max(1, link.lineStart + startDelta);
  const shifted: MindStreamLink = { ...link, lineStart };
  const lineEnd = Math.max(lineStart, (link.lineEnd ?? link.lineStart) + endDelta);
  if (lineEnd > lineStart) {
    shifted.lineEnd = lineEnd;
  } else {
    delete shifted.lineEnd;
  }
  return shifted;
}

/**
 * True when at least one edit touches the link's range (all lines 0-based,
 * pre-change): it is neither entirely above the first line nor entirely below
 * the last one. Such an edit may have changed the linked code, or shifted it in
 * a way `shiftLinkForEdits` leaves alone, so the link must be re-found from its
 * anchor. Edits that keep the line count count too (typing on a linked line).
 */
export function editsTouchLink(link: MindStreamLink, edits: LineEdit[]): boolean {
  const first = link.lineStart - 1;
  const last = (link.lineEnd ?? link.lineStart) - 1;
  return edits.some((edit) => edit.endLine >= first && edit.startLine <= last);
}

function isUnder(filePath: string, target: string): boolean {
  return filePath === target || filePath.startsWith(`${target}/`);
}

/** Follows a file or folder rename/move. Returns the same object when unaffected. */
export function renameLinkPath(link: MindStreamLink, oldPath: string, newPath: string): MindStreamLink {
  if (!isUnder(link.filePath, oldPath)) {
    return link;
  }
  return { ...link, filePath: `${newPath}${link.filePath.slice(oldPath.length)}` };
}

/** Flags links under a deleted file or folder as missing. Returns the same object when unaffected. */
export function markLinkMissingForPath(link: MindStreamLink, removedPath: string): MindStreamLink {
  if (!isUnder(link.filePath, removedPath) || link.state === "missing") {
    return link;
  }
  return { ...link, state: "missing" };
}

/**
 * `clean` with the fields of `raw` this version does not know added back.
 * A key in `optionalKeys` that `clean` left out is not restored from `raw`,
 * because its raw value was invalid and was dropped on purpose.
 */
function withExtraFields<T extends object>(raw: object, clean: T, optionalKeys: string[]): T {
  const merged = { ...raw, ...clean } as Record<string, unknown>;
  for (const key of optionalKeys) {
    if (!(key in clean)) {
      delete merged[key];
    }
  }
  return merged as unknown as T;
}

function cleanAnchor(raw: unknown, keepExtraFields: boolean): MindStreamLinkAnchor | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const a = raw as Partial<MindStreamLinkAnchor>;
  if (!Array.isArray(a.text) || a.text.length === 0 || a.text.length > MAX_ANCHOR_LINES || !a.text.every((t) => typeof t === "string")) {
    return undefined;
  }
  const anchor: MindStreamLinkAnchor = {
    text: a.text.map(normalizeLine),
    before: typeof a.before === "string" ? normalizeLine(a.before) : "",
    after: typeof a.after === "string" ? normalizeLine(a.after) : "",
  };
  const tail = a.endText;
  if (Array.isArray(tail) && tail.length > 0 && tail.length <= MAX_ANCHOR_LINES && tail.every((t) => typeof t === "string")) {
    anchor.endText = tail.map(normalizeLine);
  }
  return keepExtraFields ? withExtraFields(raw, anchor, ["endText"]) : anchor;
}

function cleanLink(raw: unknown, keepExtraFields: boolean): MindStreamLink | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const l = raw as Partial<MindStreamLink>;
  if (!isSafeRelativePath(l.filePath)) {
    return undefined;
  }
  if (!Number.isInteger(l.lineStart) || (l.lineStart as number) < 1) {
    return undefined;
  }
  const link: MindStreamLink = {
    filePath: l.filePath,
    lineStart: l.lineStart as number,
    state: LINK_STATES.includes(l.state as MindStreamLinkState) ? (l.state as MindStreamLinkState) : "ok",
  };
  if (Number.isInteger(l.lineEnd) && (l.lineEnd as number) > link.lineStart) {
    link.lineEnd = l.lineEnd;
  }
  const anchor = cleanAnchor(l.anchor, keepExtraFields);
  if (anchor) {
    link.anchor = anchor;
  }
  return keepExtraFields ? withExtraFields(raw, link, ["lineEnd", "anchor"]) : link;
}

/**
 * Validates a link from the webview, the editor or an imported request. The
 * path must stay inside the workspace, so a crafted message can never open
 * anything else. Only the known fields survive.
 */
export function sanitizeLink(raw: unknown): MindStreamLink | undefined {
  return cleanLink(raw, false);
}

/**
 * The same validation for a link read from the data file. Fields this version
 * does not know (written by a newer MindStream) are kept, so saving the file
 * again never deletes them.
 */
export function normalizeStoredLink(raw: unknown): MindStreamLink | undefined {
  return cleanLink(raw, true);
}
