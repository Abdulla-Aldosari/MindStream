/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamItem } from "./models";

/**
 * A note's revision token (`rev`): a stored per-note counter that only MindStream sets. No caller
 * sets it, not an agent, the webview, or an import file. It starts at 1 and rises by exactly 1 in
 * the save that changes what the user sees of the note, so an agent that sends back the `rev` it
 * read can tell whether the note changed since. It is not a lock and not a durable history.
 */

/** The `rev` of a new note, and of a loaded note that has none. */
export const FIRST_REV = 1;

/** Whether `value` can be stored as a `rev`: a safe whole number of 1 or more. */
export function isStoredRev(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= FIRST_REV;
}

/** The `rev` a loaded note gets: a stored value that is valid is kept, anything else becomes 1. */
export function loadedRev(value: unknown): number {
  return isStoredRev(value) ? value : FIRST_REV;
}

function sameTasks(a: MindStreamItem, b: MindStreamItem): boolean {
  const left = a.tasks ?? [];
  const right = b.tasks ?? [];
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i++) {
    if (left[i].title !== right[i].title || (left[i].completed === true) !== (right[i].completed === true)) {
      return false;
    }
  }
  return true;
}

function sameLink(a: MindStreamItem, b: MindStreamItem): boolean {
  if (!a.link || !b.link) {
    return !a.link === !b.link;
  }
  return a.link.filePath === b.link.filePath && a.link.lineStart === b.link.lineStart && (a.link.lineEnd ?? a.link.lineStart) === (b.link.lineEnd ?? b.link.lineStart);
}

/**
 * Whether two notes look the same to the user, compared field by field: title, description, type,
 * category, status, priority, archived, and the ordered tasks; with `withLink`, also the linked file
 * and lines. Dates, `rev`, the link's state and code snapshot, and any other key are left out. An
 * absent description, priority, task list, or end line reads the same as an empty one, as on screen.
 *
 * Link tracking in this window never counts as a change, so saves compare without the link; an
 * outside change of the data file and Import JSON compare with it.
 */
export function sameVisibleContent(a: MindStreamItem, b: MindStreamItem, withLink: boolean): boolean {
  return (
    a.title === b.title &&
    (a.description ?? "") === (b.description ?? "") &&
    a.typeId === b.typeId &&
    a.categoryId === b.categoryId &&
    a.status === b.status &&
    (a.priority ?? null) === (b.priority ?? null) &&
    (a.archived === true) === (b.archived === true) &&
    sameTasks(a, b) &&
    (!withLink || sameLink(a, b))
  );
}

/**
 * A copy of the notes as saved, by id, that later in-place edits of the notes cannot reach (tasks
 * and the link are copied too). Strings are shared: they never change in place.
 */
export function snapshotNotes(items: readonly MindStreamItem[]): Map<string, MindStreamItem> {
  const notes = new Map<string, MindStreamItem>();
  for (const item of items) {
    notes.set(item.id, {
      ...item,
      tasks: item.tasks?.map((task) => ({ ...task })),
      link: item.link ? { ...item.link } : undefined,
    });
  }
  return notes;
}

/**
 * Sets the `rev` of every note about to be saved from `saved`, the notes as last saved (or loaded):
 * a new id gets 1; a note whose visible content differs gets the saved `rev` + 1; any other note
 * keeps the saved `rev`. Whatever `rev` the note carries is ignored. Returns the first note whose
 * `rev` cannot rise (it would pass the largest safe integer); nothing is changed then.
 */
export function assignRevs(saved: ReadonlyMap<string, MindStreamItem>, items: MindStreamItem[], withLink: boolean): MindStreamItem | undefined {
  const revs: number[] = [];
  for (const item of items) {
    const before = saved.get(item.id);
    if (!before) {
      revs.push(FIRST_REV);
    } else if (sameVisibleContent(before, item, withLink)) {
      revs.push(before.rev);
    } else if (Number.isSafeInteger(before.rev + 1)) {
      revs.push(before.rev + 1);
    } else {
      return item;
    }
  }
  items.forEach((item, i) => {
    item.rev = revs[i];
  });
  return undefined;
}

/**
 * Brings the `rev` of notes loaded after an outside change of the data file (`loaded`, changed in
 * place) in step with the notes this window held (`memory`), matched by id. A note only in the file
 * keeps its `rev`. When the content differs (link included), the file's `rev` is kept if it is
 * higher, otherwise the note gets the window's `rev` + 1; when it is equal, the greater of the two
 * is kept. Where + 1 would pass the largest safe integer, the greater of the two is kept: a reload
 * never refuses and never saves.
 */
export function reconcileRevs(memory: readonly MindStreamItem[], loaded: readonly MindStreamItem[]): void {
  const held = new Map(memory.map((item) => [item.id, item]));
  for (const item of loaded) {
    const before = held.get(item.id);
    if (!before) {
      continue;
    }
    const higher = Math.max(item.rev, before.rev);
    if (sameVisibleContent(before, item, true) || item.rev > before.rev || !Number.isSafeInteger(before.rev + 1)) {
      item.rev = higher;
    } else {
      item.rev = before.rev + 1;
    }
  }
}
