/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ToolData } from "./mcpTypes";
import { replyBytesOf } from "./replyBudget";

/**
 * Paged reading of long text within a reply budget: the cutter shared by the
 * description pages and the Work Pause note, and the page objects of the
 * description pages. A page object holds only boundaries (UTF-16 positions),
 * never the text. No timer: an object lives until its note changes or goes,
 * until the reply-budget setting changes, until the window reloads, or until it
 * is the least recently used of more than `MAX_PAGE_OBJECTS`. No `vscode` import.
 */

/** What every page number and `rev` count as while a page is cut: 16 digits, the most digits a safe integer has. */
export const PAGE_NUMBER_STAND_IN = 1_000_000_000_000_000;

/** Most description page objects one window keeps; one more drops the least recently used. A policy number, not measured. */
export const MAX_PAGE_OBJECTS = 50;

/** True when the success reply with these fields fits a budget of `replyBytes`, measured as it is sent. */
export function fitsReply(data: ToolData, replyBytes: number): boolean {
  return replyBytesOf({ ok: true, data }) <= replyBytes;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** True when position `pos` of `text` falls between the two halves of a valid surrogate pair. */
export function splitsPair(text: string, pos: number): boolean {
  return pos > 0 && pos < text.length && isHighSurrogate(text.charCodeAt(pos - 1)) && isLowSurrogate(text.charCodeAt(pos));
}

/** The end of the code point that starts at `start`. */
function codePointEnd(text: string, start: number): number {
  return splitsPair(text, start + 1) ? start + 2 : start + 1;
}

/** `text` cut after at most `max` units, moved back one unit rather than split a surrogate pair. */
export function cutAtCodePoint(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  return text.slice(0, splitsPair(text, max) ? max - 1 : max);
}

/**
 * The end of the longest `text.slice(start, end)` with `end <= limit` for which `fits` holds, on a
 * code-point boundary; `start` when no code point fits. `fits` must hold for every shorter slice
 * when it holds for a longer one (the size of a reply grows with its text).
 */
export function longestFit(text: string, start: number, limit: number, fits: (slice: string) => boolean): number {
  if (fits(text.slice(start, limit))) {
    return splitsPair(text, limit) ? limit - 1 : limit;
  }
  let low = start;
  let high = limit;
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (fits(text.slice(start, mid))) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return splitsPair(text, low) ? low - 1 : low;
}

/**
 * Cuts `text` into pages (file `05` N2, file `11` A2) and returns the end of each page (UTF-16
 * positions, ascending; the last is `text.length`). Each page is the longest prefix of the rest whose
 * one-page reply fits (`fits`, which measures that reply with the page's text); when the rest does
 * not fit whole, the page ends just after the last line feed of that prefix, or else at a
 * code-point boundary. A valid surrogate pair is never split, every page has at least one code
 * point, and an empty text is one empty page. `replyBytes` bounds the search: every UTF-16 unit
 * takes at least one byte of the reply, so a page never has more units than the budget has bytes.
 */
export function cutPages(text: string, replyBytes: number, fits: (pageText: string) => boolean): number[] {
  if (text.length === 0) {
    return [0];
  }
  const ends: number[] = [];
  let start = 0;
  while (start < text.length) {
    const limit = Math.min(text.length, start + replyBytes);
    let end = longestFit(text, start, limit, fits);
    if (end < text.length) {
      const lineFeed = text.lastIndexOf("\n", end - 1);
      if (lineFeed >= start) {
        end = lineFeed + 1;
      }
    }
    // Not even one code point fits: the page still takes one, and the reply's final check refuses it.
    if (end <= start) {
      end = codePointEnd(text, start);
    }
    ends.push(end);
    start = end;
  }
  return ends;
}

/** The boundaries of one note's description at one `rev`, cut for one reply budget. */
export interface PageObject {
  id: string;
  rev: number;
  replyBytes: number;
  /** The end of each page, as `cutPages` returns them. */
  ends: readonly number[];
}

/** The start and end of page `page` (1-based) of an object. */
export function pageBounds(object: PageObject, page: number): { start: number; end: number } {
  return { start: page === 1 ? 0 : object.ends[page - 2], end: object.ends[page - 1] };
}

function keyOf(id: string, rev: number, replyBytes: number): string {
  return `${id}:${rev}:${replyBytes}`;
}

/**
 * The description page objects of one window, keyed by note id, `rev` and the `replyBytes` of the
 * request that made them (file `05` N2, N8). Only page 1 makes an object; any request reuses one with
 * its own key.
 */
export class DescriptionPages {
  /** In order of use: the first entry is the least recently used. */
  private readonly objects = new Map<string, PageObject>();

  /** The object with this key, now the most recently used; `undefined` when there is none. */
  find(id: string, rev: number, replyBytes: number): PageObject | undefined {
    const key = keyOf(id, rev, replyBytes);
    const object = this.objects.get(key);
    if (object) {
      this.objects.delete(key);
      this.objects.set(key, object);
    }
    return object;
  }

  /** Keeps an object as the most recently used, dropping the least recently used ones above `MAX_PAGE_OBJECTS`. */
  add(object: PageObject): void {
    const key = keyOf(object.id, object.rev, object.replyBytes);
    this.objects.delete(key);
    this.objects.set(key, object);
    for (const oldest of this.objects.keys()) {
      if (this.objects.size <= MAX_PAGE_OBJECTS) {
        break;
      }
      this.objects.delete(oldest);
    }
  }

  /** Drops the objects of a note made at another `rev`, or all of them when the note is gone (`rev` undefined). */
  dropStale(id: string, rev?: number): void {
    for (const [key, object] of this.objects) {
      if (object.id === id && object.rev !== rev) {
        this.objects.delete(key);
      }
    }
  }

  /** Drops every object: the reply-budget setting changed (file `05` N8). */
  clear(): void {
    this.objects.clear();
  }

  /** How many objects are kept. */
  get size(): number {
    return this.objects.size;
  }
}
