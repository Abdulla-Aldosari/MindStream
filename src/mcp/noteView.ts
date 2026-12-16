/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamItem, MindStreamLink, MindStreamLinkState, MindStreamPriority, MindStreamStatus } from "../models";
import { cutAtCodePoint, longestFit } from "./descriptionPages";

/**
 * Pure shaping of notes for an agent: ids and labels side by side (the agent
 * addresses by id and reads the labels), plain data only. The anchor text of a
 * link is internal and never leaves this module.
 */

/** Anything that turns a type or category id into its label (`TypesRegistry`, `CategoriesRegistry`). */
export interface LabelLookup {
  label(id: string): string;
}

export interface EntryRef {
  id: string;
  label: string;
}

/** What a summary and a detail share. */
export interface NoteBase {
  id: string;
  /** The note's revision token: what `update_note` takes back as `expectedRev`. */
  rev: number;
  title: string;
  status: MindStreamStatus;
  /** `null` when the note has no priority (unassigned). */
  priority: MindStreamPriority | null;
  type: EntryRef;
  category: EntryRef;
  archived: boolean;
  /** The stored state of the note's code link; `null` when it has no link. */
  linkState: MindStreamLinkState | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  canceledAt?: string;
}

export interface NoteSummary extends NoteBase {
  /** Present only when the note has tasks. */
  tasks?: { completed: number; total: number };
}

export interface NoteTaskView {
  /** 0-based position, the value `set_task_completed` takes. */
  index: number;
  title: string;
  completed: boolean;
}

function ref(id: string, lookup: LabelLookup): EntryRef {
  return { id, label: lookup.label(id) };
}

function toNoteBase(item: MindStreamItem, types: LabelLookup, categories: LabelLookup): NoteBase {
  const base: NoteBase = {
    id: item.id,
    rev: item.rev,
    title: item.title,
    status: item.status,
    priority: item.priority ?? null,
    type: ref(item.typeId, types),
    category: ref(item.categoryId, categories),
    archived: item.archived === true,
    linkState: item.link?.state ?? null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
  if (item.completedAt) {
    base.completedAt = item.completedAt;
  }
  if (item.canceledAt) {
    base.canceledAt = item.canceledAt;
  }
  return base;
}

export function toNoteSummary(item: MindStreamItem, types: LabelLookup, categories: LabelLookup): NoteSummary {
  const summary: NoteSummary = toNoteBase(item, types, categories);
  if (item.tasks?.length) {
    summary.tasks = { completed: item.tasks.filter((t) => t.completed).length, total: item.tasks.length };
  }
  return summary;
}

/** Task counts, in every shape that reports them (file `11` F1). */
export interface TaskCounts {
  done: number;
  total: number;
}

/** Where a link points, as an agent reads it: no state, no internal anchor. */
export interface LinkLocation {
  filePath: string;
  lineStart: number;
  /** Equal to `lineStart` for a single line. */
  lineEnd: number;
}

/**
 * The Summary of `get_note` (file `05` N1, file `11` § 0.4): a fixed set of bounded fields, never the
 * description, the tasks, the link path or the dates. Optional fields are present only when set.
 * Every field is bounded by the stored-data gate, so the largest one fits 6,000 bytes (a unit test
 * proves it with the largest allowed title).
 */
export interface NoteSummaryShape {
  id: string;
  rev: number;
  title: string;
  status: MindStreamStatus;
  priority?: MindStreamPriority;
  typeId: string;
  categoryId: string;
  archived?: true;
  /** UTF-16 units. */
  descriptionLength: number;
  /** Present only when the note has tasks. */
  taskCounts?: TaskCounts;
  /** The stored state of the code link; present only when the note has one. */
  linkState?: MindStreamLinkState;
}

/** The Full of `get_note`: the Summary fields plus the labels, the last change, the stored link, the tasks and the whole description. */
export interface NoteFullShape extends NoteSummaryShape {
  typeLabel: string;
  categoryLabel: string;
  updatedAt: string;
  /** The stored link (not re-found); present only when the note has one. */
  link?: LinkLocation;
  tasks: NoteTaskView[];
  /** `""` when the note has none. */
  description: string;
}

/** `get_note_metadata` (file `05` N6, file `11` § 0.4): facts only, never note text; every field present, `null` when unset. */
export interface NoteMetadata {
  id: string;
  rev: number;
  titleLength: number;
  status: MindStreamStatus;
  priority: MindStreamPriority | null;
  typeId: string;
  typeLabel: string;
  categoryId: string;
  categoryLabel: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  canceledAt: string | null;
  archivedAt: string | null;
  descriptionLength: number;
  /** `null` when the note has no tasks, as the Summary leaves it out. */
  taskCounts: TaskCounts | null;
  linkState: MindStreamLinkState | null;
  link: LinkLocation | null;
}

function taskCountsOf(item: MindStreamItem): TaskCounts | undefined {
  const tasks = item.tasks ?? [];
  return tasks.length ? { done: tasks.filter((t) => t.completed === true).length, total: tasks.length } : undefined;
}

/** Where a stored link points, without its state or anchor. */
export function locationOf(link: MindStreamLink): LinkLocation {
  return { filePath: link.filePath, lineStart: link.lineStart, lineEnd: link.lineEnd ?? link.lineStart };
}

/** The Summary of a stored note. */
export function noteSummaryShape(item: MindStreamItem): NoteSummaryShape {
  const counts = taskCountsOf(item);
  return {
    id: item.id,
    rev: item.rev,
    title: item.title,
    status: item.status,
    ...(item.priority ? { priority: item.priority } : {}),
    typeId: item.typeId,
    categoryId: item.categoryId,
    ...(item.archived === true ? { archived: true as const } : {}),
    descriptionLength: (item.description ?? "").length,
    ...(counts ? { taskCounts: counts } : {}),
    ...(item.link ? { linkState: item.link.state } : {}),
  };
}

/** The Full of a stored note, with the stored link. */
export function noteFullShape(item: MindStreamItem, types: LabelLookup, categories: LabelLookup): NoteFullShape {
  const summary = noteSummaryShape(item);
  const full: NoteFullShape = {
    id: summary.id,
    rev: summary.rev,
    title: summary.title,
    status: summary.status,
    ...(summary.priority ? { priority: summary.priority } : {}),
    typeId: summary.typeId,
    typeLabel: types.label(item.typeId),
    categoryId: summary.categoryId,
    categoryLabel: categories.label(item.categoryId),
    ...(summary.archived ? { archived: true as const } : {}),
    descriptionLength: summary.descriptionLength,
    ...(summary.taskCounts ? { taskCounts: summary.taskCounts } : {}),
    ...(summary.linkState ? { linkState: summary.linkState } : {}),
    updatedAt: item.updatedAt,
    ...(item.link ? { link: locationOf(item.link) } : {}),
    tasks: (item.tasks ?? []).map((t, index) => ({ index, title: t.title, completed: t.completed === true })),
    description: item.description ?? "",
  };
  return full;
}

/** The metadata of a stored note, with the stored link. */
export function noteMetadata(item: MindStreamItem, types: LabelLookup, categories: LabelLookup): NoteMetadata {
  return {
    id: item.id,
    rev: item.rev,
    titleLength: item.title.length,
    status: item.status,
    priority: item.priority ?? null,
    typeId: item.typeId,
    typeLabel: types.label(item.typeId),
    categoryId: item.categoryId,
    categoryLabel: categories.label(item.categoryId),
    archived: item.archived === true,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    completedAt: item.completedAt ?? null,
    canceledAt: item.canceledAt ?? null,
    archivedAt: item.archivedAt ?? null,
    descriptionLength: (item.description ?? "").length,
    taskCounts: taskCountsOf(item) ?? null,
    linkState: item.link?.state ?? null,
    link: item.link ? locationOf(item.link) : null,
  };
}

/** One line of a code excerpt. */
export interface ExcerptLine {
  /** 1-based line number in the file. */
  line: number;
  text: string;
  /** The line was cut (at `MAX_EXCERPT_LINE_CHARS` or by the reply budget): its text is a prefix. */
  cut?: true;
}

/**
 * A bounded, marked preview of the linked lines in the file as it is now (file `05` N5): never a
 * complete copy and never a stored value. `linesLeftOut` counts the wanted lines that were not
 * delivered at all (the `MAX_EXCERPT_LINES` cap or the budget), apart from cut lines.
 */
export interface CodeExcerpt {
  lines: ExcerptLine[];
  linesLeftOut?: number;
}

/** Why a linked note has no excerpt: no file, a file that could not be read, the notes' own data file, or lines past the end of the file. */
export type ExcerptError = "fileMissing" | "fileUnreadable" | "dataFile" | "linesGone";

/** Most lines one excerpt carries. */
export const MAX_EXCERPT_LINES = 200;
/** Longest line of an excerpt, in UTF-16 units. */
export const MAX_EXCERPT_LINE_CHARS = 2000;

/**
 * The linked lines plus `context` lines on each side, in order, with 1-based numbers, as many as
 * `fits` accepts (it measures the whole reply with that excerpt). A line longer than
 * `MAX_EXCERPT_LINE_CHARS` is cut there; the first line that does not fit whole is cut by the
 * budget, if at least one code point of it fits, and no line follows it. Every cut is at a
 * code-point boundary and marked. Returns `null` when the link points past the end of the file
 * (`linesGone`). When not even a cut first line fits, the excerpt has no lines and counts them all
 * in `linesLeftOut`.
 */
export function buildExcerpt(fileLines: readonly string[], link: MindStreamLink, context: number, fits: (excerpt: CodeExcerpt) => boolean): CodeExcerpt | null {
  const first = Math.max(1, link.lineStart - context);
  const wantedLast = Math.min(fileLines.length, (link.lineEnd ?? link.lineStart) + context);
  if (first > wantedLast) {
    return null;
  }
  const last = Math.min(wantedLast, first + MAX_EXCERPT_LINES - 1);
  /** The excerpt with `lines`, when the next line not delivered is `next`. */
  const shape = (lines: ExcerptLine[], next: number): CodeExcerpt => (next <= wantedLast ? { lines, linesLeftOut: wantedLast - next + 1 } : { lines });
  const lines: ExcerptLine[] = [];
  for (let line = first; line <= last; line++) {
    const whole = fileLines[line - 1];
    const capped = cutAtCodePoint(whole, MAX_EXCERPT_LINE_CHARS);
    const entry: ExcerptLine = capped.length < whole.length ? { line, text: capped, cut: true } : { line, text: whole };
    if (fits(shape([...lines, entry], line + 1))) {
      lines.push(entry);
      continue;
    }
    const end = longestFit(capped, 0, capped.length, (text) => fits(shape([...lines, { line, text, cut: true }], line + 1)));
    if (end > 0) {
      lines.push({ line, text: capped.slice(0, end), cut: true });
      return shape(lines, line + 1);
    }
    return shape(lines, line);
  }
  return shape(lines, last + 1);
}
