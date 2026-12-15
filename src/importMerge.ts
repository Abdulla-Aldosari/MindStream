/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { GENERAL_CATEGORY_ID, MindStreamCategoryDef, MindStreamData, MindStreamItem, MindStreamTypeDef } from "./models";
import { sameVisibleContent } from "./revision";
import { RandomSymbol, newId, takenCategoryIds, takenNoteIds, takenTypeIds } from "./ids";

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
 * Whether two notes look the same to the user, the linked file and lines
 * included (`sameVisibleContent`): a different date, `rev`, link state or any
 * other key (such as an old `statusHistory`) alone is not a difference.
 */
export function sameNoteContent(a: MindStreamItem, b: MindStreamItem): boolean {
  return sameVisibleContent(a, b, true);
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

/** Two entries of one kind that a Merge from another project could not tell apart: they have the same name (`labelKey`). */
export interface DuplicateLabels {
  kind: "type" | "category";
  labels: [string, string];
}

/**
 * The first two types, then the first two categories, of `data` whose names are the same for
 * `labelKey`, or `undefined`. A Merge from another project matches by name, so it is refused
 * before any backup or save while this project has such a pair.
 */
export function findDuplicateLabels(data: MindStreamData): DuplicateLabels | undefined {
  const lists: [DuplicateLabels["kind"], { label: string }[]][] = [
    ["type", data.types],
    ["category", data.categories],
  ];
  for (const [kind, list] of lists) {
    const seen = new Map<string, string>();
    for (const def of list) {
      const key = labelKey(def.label);
      const first = seen.get(key);
      if (first !== undefined) {
        return { kind, labels: [first, def.label] };
      }
      seen.set(key, def.label);
    }
  }
  return undefined;
}

/** A map from a foreign id to a new id of the destination, drawn once per distinct value. */
class IdRemap {
  private readonly ids = new Map<string, string>();

  constructor(
    private readonly taken: Set<string>,
    private readonly random?: RandomSymbol
  ) {}

  /** The destination id already given to `foreign`, if any. */
  get(foreign: string): string | undefined {
    return this.ids.get(foreign);
  }

  set(foreign: string, id: string): void {
    this.ids.set(foreign, id);
  }

  /** The id given to `foreign`, drawing a new one (unique in its kind) the first time. */
  draw(foreign: string): string {
    const known = this.ids.get(foreign);
    if (known !== undefined) {
      return known;
    }
    const id = newId(this.taken, this.random);
    this.taken.add(id);
    this.ids.set(foreign, id);
    return id;
  }
}

/**
 * Plans a Merge of a file from another project (a different `workspaceID`, or none) into `target`
 * without changing either (file `04` I5): it only adds. Ids of the other project are never kept:
 * - a type matches a type of `target` with the same name (`labelKey`), else it is added with a new id;
 * - the file's built-in category (`00000012`), and any category named like the built-in, go to the
 *   built-in; another category matches by name, else it is added with a new id and its
 *   `defaultTypeId` remapped (dropped when the file has no such type);
 * - several entries of the file may go to one entry here; a matched entry keeps its own name and settings;
 * - every note is added with a new id, its type and category remapped; a reference the file cannot
 *   resolve gets one new id per distinct value, in its own kind. The note's other keys are kept.
 * Importing the same file twice adds its notes twice. The current Work Pause note stays. The caller
 * refuses first when `findDuplicateLabels(target)` finds a pair.
 */
export function planForeignMerge(target: MindStreamData, incoming: MindStreamData, random?: RandomSymbol): MergePlan {
  const data = structuredClone(target);
  const source = structuredClone(incoming);
  const typeIds = new IdRemap(takenTypeIds(data), random);
  const categoryIds = new IdRemap(takenCategoryIds(data), random);
  const noteIds = new Set(takenNoteIds(data));
  const summary: MergeSummary = { typesAdded: 0, typesMatched: 0, categoriesAdded: 0, categoriesMatched: 0, notesAdded: 0, notesUnchanged: 0, notesUpdated: 0, notesKept: 0 };

  const typeByName = new Map(data.types.map((t) => [labelKey(t.label), t.id] as const));
  let typeOrder = maxOrder(data.types);
  for (const t of source.types) {
    const key = labelKey(t.label);
    const match = typeByName.get(key);
    if (match !== undefined) {
      typeIds.set(t.id, match);
      summary.typesMatched++;
      continue;
    }
    const id = typeIds.draw(t.id);
    typeOrder += 10;
    data.types.push({ ...t, id, order: typeOrder });
    typeByName.set(key, id);
    summary.typesAdded++;
  }

  const builtIn = data.categories.find((c) => c.id === GENERAL_CATEGORY_ID);
  const categoryByName = new Map<string, string>();
  for (const c of data.categories) {
    if (!categoryByName.has(labelKey(c.label))) {
      categoryByName.set(labelKey(c.label), c.id);
    }
  }
  if (builtIn) {
    categoryByName.set(labelKey(builtIn.label), builtIn.id);
  }
  let categoryOrder = maxOrder(data.categories);
  for (const c of source.categories) {
    const key = labelKey(c.label);
    const match = c.id === GENERAL_CATEGORY_ID && builtIn ? builtIn.id : categoryByName.get(key);
    if (match !== undefined) {
      categoryIds.set(c.id, match);
      summary.categoriesMatched++;
      continue;
    }
    const id = categoryIds.draw(c.id);
    // Only the built-in is the default category; an added one never is.
    const added: MindStreamCategoryDef = { ...c, id, order: (categoryOrder += 10) };
    // Only the built-in is the default category; the file's other choice of type is remapped below.
    delete added.isDefault;
    delete added.defaultTypeId;
    const mappedType = c.defaultTypeId === undefined ? undefined : typeIds.get(c.defaultTypeId);
    if (mappedType !== undefined) {
      added.defaultTypeId = mappedType;
    }
    data.categories.push(added);
    categoryByName.set(key, id);
    summary.categoriesAdded++;
  }

  for (const raw of source.items) {
    const id = newId(noteIds, random);
    noteIds.add(id);
    data.items.push({ ...raw, id, typeId: typeIds.draw(raw.typeId), categoryId: categoryIds.draw(raw.categoryId) });
    summary.notesAdded++;
  }
  return { data, summary };
}
