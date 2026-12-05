/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamCategoryDef, MindStreamData, MindStreamItem, MindStreamTypeDef } from "./models";

export interface MergeSummary {
  typesAdded: number;
  /** Imported types that are already here (same name, or same id after a rename). */
  typesMatched: number;
  categoriesAdded: number;
  categoriesMatched: number;
  notesAdded: number;
  /** Imported notes that look the same as the current note with their id (dates do not count). */
  notesUnchanged: number;
  /** Imported notes that differ and were changed later than the current one: they replaced it. */
  notesUpdated: number;
  /** Imported notes that differ but are not newer than the current one: the current note stays. */
  notesKept: number;
}

export interface MergePlan {
  data: MindStreamData;
  summary: MergeSummary;
}

/** The comparison key of a type or category name: case, outer spaces and repeated spaces do not count. */
export function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * What the user sees of a note, in a fixed order: title, description, type,
 * category, status, priority, archived, tasks, and the linked file and lines.
 * Dates (created, updated, completed, canceled, archived), the link's state and
 * code snapshot, and any other key (such as an old `statusHistory`) are left
 * out. An absent description, priority, task list, or end line reads the same
 * as an empty one, as it does on screen.
 */
function visibleContent(item: MindStreamItem): string {
  const link = item.link ? { filePath: item.link.filePath, lineStart: item.link.lineStart, lineEnd: item.link.lineEnd ?? item.link.lineStart } : null;
  return JSON.stringify([
    item.title,
    item.description ?? "",
    item.typeId,
    item.categoryId,
    item.status,
    item.priority ?? null,
    item.archived === true,
    (item.tasks ?? []).map((task) => [task.title, task.completed === true]),
    link,
  ]);
}

/** Whether two notes look the same to the user (see `visibleContent`): a different date alone is not a difference. */
export function sameNoteContent(a: MindStreamItem, b: MindStreamItem): boolean {
  return visibleContent(a) === visibleContent(b);
}

function maxOrder(list: { order?: number }[]): number {
  return list.reduce((max, entry) => Math.max(max, typeof entry.order === "number" ? entry.order : 0), 0);
}

/**
 * Whether time `a` is later than time `b`. A missing or invalid `a` is never
 * newer; a valid `a` is newer than a missing or invalid `b`. Equal is not newer.
 */
export function isNewer(a: string | undefined, b: string | undefined): boolean {
  const ta = typeof a === "string" ? Date.parse(a) : NaN;
  const tb = typeof b === "string" ? Date.parse(b) : NaN;
  return !Number.isNaN(ta) && (Number.isNaN(tb) || ta > tb);
}

/**
 * Matches the imported definitions to the current ones and adds the rest to
 * `target` (in place). A name match wins over an id match, so notes follow the
 * name the user sees; an id match without a name match is the same entry
 * renamed on one side. The current entries never change. Returns the map from
 * every imported id to the id it now has.
 */
function mergeDefinitions<T extends MindStreamTypeDef | MindStreamCategoryDef>(
  target: T[],
  incoming: T[],
  prepare: (def: T) => T
): { ids: Map<string, string>; added: number; matched: number } {
  const byName = new Map<string, string>();
  for (const def of target) {
    if (!byName.has(labelKey(def.label))) {
      byName.set(labelKey(def.label), def.id);
    }
  }
  const knownIds = new Set(target.map((def) => def.id));
  const ids = new Map<string, string>();
  let order = maxOrder(target);
  let added = 0;
  let matched = 0;
  for (const def of incoming) {
    const key = labelKey(def.label);
    const sameName = byName.get(key);
    if (sameName !== undefined) {
      ids.set(def.id, sameName);
      matched++;
      continue;
    }
    if (knownIds.has(def.id)) {
      ids.set(def.id, def.id);
      matched++;
      continue;
    }
    order += 10;
    target.push({ ...prepare(def), order });
    byName.set(key, def.id);
    knownIds.add(def.id);
    ids.set(def.id, def.id);
    added++;
  }
  return { ids, added, matched };
}

/**
 * Plans a merge of `incoming` into `target` without changing either: the
 * result is a new data object to save in one write. Types and categories are
 * matched by name first (so a project's default types never repeat), and every
 * imported note is moved to the matching ids. Then, by note id:
 * - a new id is added;
 * - a note that looks the same as the current one (`sameNoteContent`) is
 *   skipped, so the current one keeps its dates;
 * - otherwise the note with the later `updatedAt` stays: a newer imported note
 *   replaces the current one, and a tie, an older one, or a missing date keeps
 *   the current one.
 * Nothing is ever removed, and the current Work Pause note is kept.
 */
export function planMerge(target: MindStreamData, incoming: MindStreamData): MergePlan {
  const data = structuredClone(target);
  const source = structuredClone(incoming);

  const types = mergeDefinitions(data.types, source.types, (t) => t);
  const categories = mergeDefinitions(data.categories, source.categories, (c) => {
    if (c.defaultTypeId === undefined) {
      return c;
    }
    return { ...c, defaultTypeId: types.ids.get(c.defaultTypeId) ?? c.defaultTypeId };
  });

  const summary: MergeSummary = {
    typesAdded: types.added,
    typesMatched: types.matched,
    categoriesAdded: categories.added,
    categoriesMatched: categories.matched,
    notesAdded: 0,
    notesUnchanged: 0,
    notesUpdated: 0,
    notesKept: 0,
  };

  const indexById = new Map(data.items.map((item, index) => [item.id, index]));
  for (const raw of source.items) {
    const item: MindStreamItem = { ...raw, typeId: types.ids.get(raw.typeId) ?? raw.typeId, categoryId: categories.ids.get(raw.categoryId) ?? raw.categoryId };
    const index = indexById.get(item.id);
    if (index === undefined) {
      indexById.set(item.id, data.items.length);
      data.items.push(item);
      summary.notesAdded++;
      continue;
    }
    const current = data.items[index];
    if (sameNoteContent(current, item)) {
      summary.notesUnchanged++;
      continue;
    }
    if (isNewer(item.updatedAt, current.updatedAt)) {
      data.items[index] = item;
      summary.notesUpdated++;
    } else {
      summary.notesKept++;
    }
  }
  return { data, summary };
}
