/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MINDSTREAM_STATUSES, MindStreamItem, MindStreamLinkState, MindStreamPriority, MindStreamStatus, MindStreamWorkPauseNote } from "../models";
import { IStorage, agentRefusalText, blockedSaveAgentRefusal, isDataFilePath } from "../storage";
import { ItemsStore } from "../itemsStore";
import { TypesRegistry } from "../typesRegistry";
import { CategoriesRegistry } from "../categoriesRegistry";
import { WorkPauseStore } from "../workPauseStore";
import { LinkFileCauses, LinkFiles, LinkTracker } from "../linkTracker";
import { PRIORITIES } from "../priority";
import { ERROR_CODES, checkedId, noteNotFound } from "../domainError";
import { invalid } from "../noteInput";
import { AGENT_RULES_VERSION } from "./agentRules";
import { DescriptionPages, PAGE_NUMBER_STAND_IN, cutPages, fitsReply, pageBounds } from "./descriptionPages";
import {
  CodeExcerpt,
  ExcerptError,
  LinkLocation,
  NoteFullShape,
  NoteMetadata,
  NoteSummary,
  NoteSummaryShape,
  NoteTaskView,
  buildExcerpt,
  locationOf,
  noteFullShape,
  noteMetadata,
  noteSummaryShape,
  toNoteSummary,
} from "./noteView";
import { replyTooLarge } from "./replyBudget";
import { ToolRefusal } from "./toolErrors";

/** Notes returned when a caller gives no `limit`. */
export const DEFAULT_LIST_LIMIT = 50;
/** Most notes one call returns. */
export const MAX_LIST_LIMIT = 200;
/** Lines of context on each side of the linked code when a caller gives no `excerptLines`. */
export const DEFAULT_EXCERPT_CONTEXT = 3;
/** Most lines of context on each side that a caller can ask for. */
export const MAX_EXCERPT_CONTEXT = 20;

const LINK_STATES: readonly MindStreamLinkState[] = ["ok", "changed", "missing"];
const ARCHIVED_MODES = ["exclude", "include", "only"] as const;
const FILTER_FIELDS = ["status", "typeId", "categoryId", "priority", "archived", "hasLink", "linkState", "text", "limit", "offset"] as const;

export type ArchivedMode = (typeof ARCHIVED_MODES)[number];
export type PriorityFilter = MindStreamPriority | "none";

/** Raw input from any caller: every field is checked by `listNotes`. */
export interface ListNotesFilter {
  status?: unknown;
  typeId?: unknown;
  categoryId?: unknown;
  priority?: unknown;
  archived?: unknown;
  hasLink?: unknown;
  linkState?: unknown;
  text?: unknown;
  limit?: unknown;
  offset?: unknown;
}

export interface NoteListResult {
  notes: NoteSummary[];
  /** How many notes match, before `offset` and `limit`. */
  total: number;
  offset: number;
  limit: number;
}

/** One page of a note's description (file `05` N2). */
export interface DescriptionPage {
  id: string;
  rev: number;
  page: number;
  pages: number;
  /** `page + 1`, or `null` on the last page. */
  nextPage: number | null;
  text: string;
}

/** One slice of a note's tasks (file `05` N5), with the counts of file `01` E3. */
export interface TaskSlice {
  id: string;
  rev: number;
  tasks: NoteTaskView[];
  total: number;
  returned: number;
  offset: number;
  /** Where the next slice starts, or `null` after the last task. */
  nextOffset: number | null;
}

/** `get_note_link` (file `05` N7): only `id` when the note has no link. */
export interface NoteLinkView {
  id: string;
  linkState?: MindStreamLinkState;
  link?: LinkLocation;
  excerpt?: CodeExcerpt;
  excerptError?: ExcerptError;
}

export interface TypeOverview {
  id: string;
  label: string;
  icon: string | null;
  /** Notes of this type, archived ones included. */
  noteCount: number;
}

export interface CategoryOverview {
  id: string;
  label: string;
  isDefault: boolean;
  defaultTypeId: string | null;
  /** Notes in this category, archived ones included. */
  noteCount: number;
}

/** One page of the Work Pause note (file `11` A2): stateless, no page object. */
export interface WorkPauseView {
  page: number;
  pages: number;
  nextPage: number | null;
  text: string;
  updatedAt: string;
  paused: boolean;
}

export interface ProjectSummary {
  /** Notes that are not archived, by status. */
  statusCounts: Record<MindStreamStatus, number>;
  /** Notes that are not archived, by priority; `none` counts the unassigned ones. */
  priorityCounts: Record<PriorityFilter, number>;
  archivedCount: number;
  /** Notes that are not archived and have a code link, by the link's stored state. */
  linkStateCounts: Record<MindStreamLinkState, number>;
  priorityEnabled: boolean;
  workPaused: boolean;
  /** Why saving is off (the kind of problem and what to tell the user, never a file name or path), or `null` while saving works. */
  storageProblem: string | null;
  /** Every code a refused write can carry. */
  errorCodes: string[];
  /** The version of the current agent rules (the number in the heading of the snippet the user copies). */
  agentRulesVersion: number;
}

export interface NotesQueryDeps {
  storage: IStorage;
  items: ItemsStore;
  types: TypesRegistry;
  categories: CategoriesRegistry;
  workPause: WorkPauseStore;
  /** Re-finds a note's code when its details are read. */
  links: LinkTracker;
  /** Reads workspace files for the code excerpt, keeping why a read failed (`get_note_link`). */
  files: LinkFiles & LinkFileCauses;
  /** True unless the `mindstream.priority.style` setting is "off". */
  priorityEnabled: () => boolean;
}

interface CleanFilter {
  status?: MindStreamStatus[];
  typeId?: string;
  categoryId?: string;
  priority?: PriorityFilter[];
  archived: ArchivedMode;
  hasLink?: boolean;
  linkState?: MindStreamLinkState[];
  text?: string;
  limit: number;
  offset: number;
}

/** A non-empty list of values taken from `allowed`, without repeats. */
function cleanChoices<T extends string>(raw: unknown, field: string, allowed: readonly T[]): T[] {
  const fix = `Use a list with some of: ${allowed.join(", ")}.`;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw invalid(`${field} must be a non-empty list`, fix);
  }
  const values: T[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || !(allowed as readonly string[]).includes(entry)) {
      throw invalid(`"${String(entry)}" is not a valid value of ${field}`, fix);
    }
    if (!values.includes(entry as T)) {
      values.push(entry as T);
    }
  }
  return values;
}

/** A filter id, case-folded and checked like every id a caller sends (file `04` I3, I6). Whether it must exist is file `06` (Stage 8). */
function cleanId(raw: unknown, kind: "type" | "category"): string {
  return checkedId(kind, raw);
}

function cleanInteger(raw: unknown, field: string, min: number, max: number): number {
  if (!Number.isInteger(raw) || (raw as number) < min || (raw as number) > max) {
    throw invalid(`${field} must be a whole number from ${min} to ${max}`, `Send ${field} between ${min} and ${max}.`);
  }
  return raw as number;
}

/** A whole number that is a safe integer and at least `min`, else `INVALID_INPUT` (file `05` N3 step 3). */
function cleanSafeInteger(raw: unknown, field: string, min: number, fix: string): number {
  if (!Number.isSafeInteger(raw) || (raw as number) < min) {
    throw invalid(`${field} must be a whole number of ${min} or more`, fix);
  }
  return raw as number;
}

/** The `expectedRev` of a guarded read: required, a safe integer. */
function cleanExpectedRev(raw: unknown): number {
  if (!Number.isSafeInteger(raw)) {
    throw invalid("expectedRev must be a whole number", "Pass the note's rev as you read it with get_note or list_notes.");
  }
  return raw as number;
}

/** The `CONFLICT` of a guarded read: the current `rev` and no note content (file `05` N3). Task slices restart at offset 0. */
function readConflict(id: string, expectedRev: number, rev: number, restart: "page" | "offset"): ToolRefusal {
  const from = restart === "page" ? "page 1" : "offset 0";
  return new ToolRefusal({
    ok: false,
    code: "CONFLICT",
    message: `The note changed since your rev ${expectedRev} (now ${rev}).`,
    fix: `Discard what you read and start again from ${from} with rev ${rev}.`,
    fields: { id, rev },
  });
}

/** A page above 1 asked when no page object exists for its key (file `05` N3). */
function pagesNotReady(id: string): ToolRefusal {
  return new ToolRefusal({
    ok: false,
    code: "PAGES_NOT_READY",
    message: `The pages of the note "${id}" are not prepared for this request.`,
    fix: "Read the description again from page 1.",
    fields: { id },
  });
}

function cleanArchived(raw: unknown): ArchivedMode {
  if (typeof raw !== "string" || !(ARCHIVED_MODES as readonly string[]).includes(raw)) {
    throw invalid(`"${String(raw)}" is not a valid value of archived`, `Use one of: ${ARCHIVED_MODES.join(", ")}.`);
  }
  return raw as ArchivedMode;
}

function cleanFilter(raw: unknown): CleanFilter {
  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) {
    throw invalid("the filter must be an object", "Send the filter fields as an object, or nothing to list every note.");
  }
  const input = (raw ?? {}) as Record<string, unknown>;
  const unknownFields = Object.keys(input).filter((key) => !(FILTER_FIELDS as readonly string[]).includes(key));
  if (unknownFields.length) {
    throw invalid(`the filter has unknown fields: ${unknownFields.join(", ")}`, `Use only: ${FILTER_FIELDS.join(", ")}.`);
  }
  const clean: CleanFilter = { archived: "exclude", limit: DEFAULT_LIST_LIMIT, offset: 0 };
  if (input.status !== undefined) {
    clean.status = cleanChoices(input.status, "status", MINDSTREAM_STATUSES);
  }
  if (input.typeId !== undefined) {
    clean.typeId = cleanId(input.typeId, "type");
  }
  if (input.categoryId !== undefined) {
    clean.categoryId = cleanId(input.categoryId, "category");
  }
  if (input.priority !== undefined) {
    clean.priority = cleanChoices<PriorityFilter>(input.priority, "priority", [...PRIORITIES, "none"]);
  }
  if (input.archived !== undefined) {
    clean.archived = cleanArchived(input.archived);
  }
  if (input.hasLink !== undefined) {
    if (typeof input.hasLink !== "boolean") {
      throw invalid("hasLink must be true or false", "Send true for notes with a code link, false for notes without one.");
    }
    clean.hasLink = input.hasLink;
  }
  if (input.linkState !== undefined) {
    clean.linkState = cleanChoices(input.linkState, "linkState", LINK_STATES);
  }
  if (input.text !== undefined) {
    if (typeof input.text !== "string" || !input.text.trim()) {
      throw invalid("text must be a non-empty string", "Send the words to look for, or leave text out.");
    }
    clean.text = input.text.trim().toLocaleLowerCase();
  }
  if (input.limit !== undefined) {
    clean.limit = cleanInteger(input.limit, "limit", 1, MAX_LIST_LIMIT);
  }
  if (input.offset !== undefined) {
    clean.offset = cleanInteger(input.offset, "offset", 0, Number.MAX_SAFE_INTEGER);
  }
  return clean;
}

/** Position of a priority in the sort order: critical first, unassigned last. */
function priorityRank(priority: MindStreamPriority | undefined): number {
  return priority ? PRIORITIES.indexOf(priority) : PRIORITIES.length;
}

/**
 * Everything an agent reads, as plain functions: no `vscode`, no MCP SDK. Reads
 * never refuse because work is paused or saving is off: they only look at the
 * data (after picking up a change made outside this instance). While the
 * workspace is stopped (a data file that is newer or not valid), no read runs:
 * every tool refuses first (`NotesService.checkNotStopped`).
 */
export class NotesQuery {
  /** The description page objects of this window (file `05` N2, N8). */
  readonly pages = new DescriptionPages();

  constructor(private readonly deps: NotesQueryDeps) {}

  private refresh(): void {
    this.deps.storage.reloadIfExternal();
  }

  /**
   * The note a read names, after the id step of file `04` I6 (the form, `INVALID_INPUT`; then an exact
   * lookup that includes archived notes, `NOT_FOUND`). The page objects of a note made at another
   * `rev`, or of a note that is gone, are dropped here (file `05` N8).
   */
  private readNote(rawId: unknown): MindStreamItem {
    this.refresh();
    const id = checkedId("note", rawId);
    const note = this.deps.items.get(id);
    this.pages.dropStale(id, note?.rev);
    if (!note) {
      throw noteNotFound(rawId);
    }
    return note;
  }

  /** Notes matching the filter, most important first (priority, then the latest change). */
  listNotes(filter?: ListNotesFilter): NoteListResult {
    const f = cleanFilter(filter);
    this.refresh();
    const { items, types, categories } = this.deps;
    const matching = items
      .list(true)
      .filter((note) => {
        if (f.archived === "exclude" && note.archived) {
          return false;
        }
        if (f.archived === "only" && !note.archived) {
          return false;
        }
        if (f.status && !f.status.includes(note.status)) {
          return false;
        }
        if (f.typeId !== undefined && note.typeId !== f.typeId) {
          return false;
        }
        if (f.categoryId !== undefined && note.categoryId !== f.categoryId) {
          return false;
        }
        if (f.priority && !f.priority.includes(note.priority ?? "none")) {
          return false;
        }
        if (f.hasLink !== undefined && Boolean(note.link) !== f.hasLink) {
          return false;
        }
        if (f.linkState && (!note.link || !f.linkState.includes(note.link.state))) {
          return false;
        }
        if (f.text !== undefined) {
          const haystack = [note.title, note.description ?? "", ...(note.tasks ?? []).map((t) => t.title)].join("\n").toLocaleLowerCase();
          if (!haystack.includes(f.text)) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || b.updatedAt.localeCompare(a.updatedAt));
    return {
      notes: matching.slice(f.offset, f.offset + f.limit).map((note) => toNoteSummary(note, types, categories)),
      total: matching.length,
      offset: f.offset,
      limit: f.limit,
    };
  }

  /**
   * One note (file `05` N1): the Full when it fits the request's reply budget, measured as it is
   * sent, else the Summary. Shows the stored link: no re-find, no file read, no page object.
   */
  getNote(rawId: unknown, replyBytes: number): NoteFullShape | NoteSummaryShape {
    const note = this.readNote(rawId);
    const full = noteFullShape(note, this.deps.types, this.deps.categories);
    return fitsReply({ ...full }, replyBytes) ? full : noteSummaryShape(note);
  }

  /**
   * One page of a note's description (file `05` N2, N3). The checks run in the order of N3: the id,
   * `expectedRev` and `page`, the `rev` (`CONFLICT`), the page object (only page 1 makes one,
   * else `PAGES_NOT_READY`), then a page above `pages`. Each page is cut for the budget of the
   * request that made the object, with every number counted at 16 digits.
   */
  getNoteDescription(rawId: unknown, rawExpectedRev: unknown, rawPage: unknown, replyBytes: number): DescriptionPage {
    const note = this.readNote(rawId);
    const expectedRev = cleanExpectedRev(rawExpectedRev);
    const page = rawPage === undefined ? 1 : cleanSafeInteger(rawPage, "page", 1, "Ask page 1 first, then each nextPage.");
    if (expectedRev !== note.rev) {
      throw readConflict(note.id, expectedRev, note.rev, "page");
    }
    const text = note.description ?? "";
    let object = this.pages.find(note.id, note.rev, replyBytes);
    if (!object) {
      if (page > 1) {
        throw pagesNotReady(note.id);
      }
      const n = PAGE_NUMBER_STAND_IN;
      const ends = cutPages(text, replyBytes, (pageText) => fitsReply({ id: note.id, rev: n, page: n, pages: n, nextPage: n, text: pageText }, replyBytes));
      object = { id: note.id, rev: note.rev, replyBytes, ends };
      this.pages.add(object);
    }
    const pages = object.ends.length;
    if (page > pages) {
      throw invalid(`page ${page} does not exist: the description has ${pages} pages at rev ${note.rev}`, `Ask a page from 1 to ${pages}.`);
    }
    const { start, end } = pageBounds(object, page);
    return { id: note.id, rev: note.rev, page, pages, nextPage: page < pages ? page + 1 : null, text: text.slice(start, end) };
  }

  /**
   * Whole tasks in order from `offset` while the reply fits the budget (file `05` N5). No page object:
   * a task's position does not move when the budget changes. `offset` equal to the count is an empty
   * last slice; above it is `INVALID_INPUT`.
   */
  getNoteTasks(rawId: unknown, rawExpectedRev: unknown, rawOffset: unknown, replyBytes: number): TaskSlice {
    const note = this.readNote(rawId);
    const expectedRev = cleanExpectedRev(rawExpectedRev);
    const offset = rawOffset === undefined ? 0 : cleanSafeInteger(rawOffset, "offset", 0, "Start at offset 0, then send each nextOffset.");
    if (expectedRev !== note.rev) {
      throw readConflict(note.id, expectedRev, note.rev, "offset");
    }
    const all: NoteTaskView[] = (note.tasks ?? []).map((t, index) => ({ index, title: t.title, completed: t.completed === true }));
    const total = all.length;
    if (offset > total) {
      throw invalid(`offset ${offset} is above the ${total} tasks of the note`, `Send an offset from 0 to ${total}.`);
    }
    const slice = (count: number): TaskSlice => ({
      id: note.id,
      rev: note.rev,
      tasks: all.slice(offset, offset + count),
      total,
      returned: count,
      offset,
      nextOffset: offset + count < total ? offset + count : null,
    });
    let count = 0;
    while (offset + count < total && fitsReply({ ...slice(count + 1) }, replyBytes)) {
      count += 1;
    }
    // Every task is bounded (40 x 250), so one always fits; if not, the reply's final check refuses it rather than skip the task.
    return slice(count === 0 && offset < total ? 1 : count);
  }

  /** The facts of a note, never its text (file `05` N6). A link path that cannot fit the reply is `REPLY_TOO_LARGE` with the id. */
  getNoteMetadata(rawId: unknown, replyBytes: number): NoteMetadata {
    const note = this.readNote(rawId);
    const metadata = noteMetadata(note, this.deps.types, this.deps.categories);
    if (!fitsReply({ ...metadata }, replyBytes)) {
      throw new ToolRefusal(replyTooLarge(replyBytes, note.id));
    }
    return metadata;
  }

  /**
   * The only note read that re-finds the link (file `05` N7): a re-find can store a moved link
   * without raising `rev` (file `03` R3). The data-file check runs before any file access; after the
   * re-find the note is looked up again (`NOT_FOUND` if it is gone). The excerpt is bounded (N5); a
   * link path that cannot fit even with no lines is `REPLY_TOO_LARGE` with the id.
   */
  async getNoteLink(rawId: unknown, rawExcerptLines: unknown, replyBytes: number): Promise<NoteLinkView> {
    const found = this.readNote(rawId);
    const context = rawExcerptLines === undefined ? DEFAULT_EXCERPT_CONTEXT : cleanInteger(rawExcerptLines, "excerptLines", 0, MAX_EXCERPT_CONTEXT);
    const { items, links, files } = this.deps;
    const id = found.id;
    const bounded = (view: NoteLinkView): NoteLinkView => {
      if (!fitsReply({ ...view }, replyBytes)) {
        throw new ToolRefusal(replyTooLarge(replyBytes, id));
      }
      return view;
    };
    if (!found.link) {
      return { id };
    }
    // The notes' own storage is never read or shown as code, even through a link made before this rule existed.
    if (isDataFilePath(found.link.filePath)) {
      return bounded({ id, linkState: found.link.state, link: locationOf(found.link), excerptError: "dataFile" });
    }
    await links.resolveItem(id);
    const note = items.get(id);
    if (!note) {
      throw noteNotFound(rawId);
    }
    const link = note.link;
    if (!link) {
      return { id };
    }
    const base: NoteLinkView = { id, linkState: link.state, link: locationOf(link) };
    // The cause comes from the real read error (file `11` § 0.4): a file that does not exist is
    // `fileMissing`, one that exists but cannot be read is `fileUnreadable`. The re-find above still
    // stores `missing` for both, as before the reform (DEC-31).
    const read = await files.readWithCause(link.filePath);
    if (!items.get(id)) {
      throw noteNotFound(rawId);
    }
    if ("fault" in read) {
      return bounded({ ...base, excerptError: read.fault === "missing" ? "fileMissing" : "fileUnreadable" });
    }
    // The re-find found no file, but it is back now: report what the re-find stored.
    if (link.state === "missing") {
      return bounded({ ...base, excerptError: "fileMissing" });
    }
    const excerpt = buildExcerpt(read.lines, link, context, (candidate) => fitsReply({ ...base, excerpt: candidate }, replyBytes));
    return bounded(excerpt ? { ...base, excerpt } : { ...base, excerptError: "linesGone" });
  }

  listTypesAndCategories(): { types: TypeOverview[]; categories: CategoryOverview[] } {
    this.refresh();
    const { types, categories } = this.deps;
    return {
      types: types.list().map((t) => ({ id: t.id, label: t.label, icon: t.icon ?? null, noteCount: types.countItems(t.id) })),
      categories: categories.list().map((c) => ({
        id: c.id,
        label: c.label,
        isDefault: c.isDefault === true,
        defaultTypeId: c.defaultTypeId ?? null,
        noteCount: categories.countItems(c.id),
      })),
    };
  }

  /**
   * One page of the user's own Work Pause note (file `11` A2); readable while work is paused. A
   * never-saved note reads as empty. Stateless: the pages are cut again on every request, by the rule
   * of the description pages, with the numbers counted at 16 digits and `paused` at its longer value.
   */
  getWorkPauseNote(rawPage: unknown, replyBytes: number): WorkPauseView {
    const page = rawPage === undefined ? 1 : cleanSafeInteger(rawPage, "page", 1, "Ask page 1 first, then each nextPage.");
    this.refresh();
    const note: MindStreamWorkPauseNote = this.deps.workPause.get();
    const n = PAGE_NUMBER_STAND_IN;
    const ends = cutPages(note.text, replyBytes, (pageText) => fitsReply({ page: n, pages: n, nextPage: n, text: pageText, updatedAt: note.updatedAt, paused: false }, replyBytes));
    const pages = ends.length;
    if (page > pages) {
      throw invalid(`page ${page} does not exist: the Work Pause note has ${pages} pages`, `Ask a page from 1 to ${pages}.`);
    }
    const start = page === 1 ? 0 : ends[page - 2];
    return { page, pages, nextPage: page < pages ? page + 1 : null, text: note.text.slice(start, ends[page - 1]), updatedAt: note.updatedAt, paused: note.paused };
  }

  projectSummary(): ProjectSummary {
    this.refresh();
    const { items, storage, workPause, priorityEnabled } = this.deps;
    const statusCounts = Object.fromEntries(MINDSTREAM_STATUSES.map((s) => [s, 0])) as Record<MindStreamStatus, number>;
    const priorityCounts = Object.fromEntries([...PRIORITIES, "none"].map((p) => [p, 0])) as Record<PriorityFilter, number>;
    const linkStateCounts = Object.fromEntries(LINK_STATES.map((s) => [s, 0])) as Record<MindStreamLinkState, number>;
    let archivedCount = 0;
    for (const note of items.list(true)) {
      if (note.archived) {
        archivedCount += 1;
        continue;
      }
      statusCounts[note.status] += 1;
      priorityCounts[note.priority ?? "none"] += 1;
      if (note.link) {
        linkStateCounts[note.link.state] += 1;
      }
    }
    const problem = storage.getProblem();
    return {
      statusCounts,
      priorityCounts,
      archivedCount,
      linkStateCounts,
      priorityEnabled: priorityEnabled(),
      workPaused: workPause.isPaused(),
      storageProblem: problem ? agentRefusalText(blockedSaveAgentRefusal(problem)) : null,
      errorCodes: [...ERROR_CODES],
      agentRulesVersion: AGENT_RULES_VERSION,
    };
  }
}
