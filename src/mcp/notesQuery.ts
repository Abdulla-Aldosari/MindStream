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
import { checkedId, idNotFound, noteNotFound, quoted } from "../domainError";
import { invalid } from "../noteInput";
import { AGENT_RULES_VERSION } from "./agentRules";
import { DescriptionPages, PAGE_NUMBER_STAND_IN, cutPages, fitsReply, pageBounds } from "./descriptionPages";
import { Clock, ListSnapshot, ListSnapshots, ListTool, checkedToken, expiresInOf, listPageMax, rowsThatFit } from "./listSnapshots";
import {
  CodeExcerpt,
  ExcerptError,
  LinkLocation,
  NoteFullShape,
  NoteMetadata,
  NoteSummaryShape,
  NoteTaskView,
  buildExcerpt,
  locationOf,
  noteFullShape,
  noteMetadata,
  noteSummaryShape,
} from "./noteView";
import type { ToolData } from "./mcpTypes";
import { replyTooLarge } from "./replyBudget";
import { ToolRefusal } from "./toolErrors";

/** Lines of context on each side of the linked code when a caller gives no `excerptLines`. */
export const DEFAULT_EXCERPT_CONTEXT = 3;
/** Most lines of context on each side that a caller can ask for. */
export const MAX_EXCERPT_CONTEXT = 20;

const LINK_STATES: readonly MindStreamLinkState[] = ["ok", "changed", "missing"];
const ARCHIVED_MODES = ["exclude", "include", "only"] as const;
/** The filter fields of `list_notes`: none may be sent with a token (file `06` L1). */
const FILTER_FIELDS = ["status", "typeId", "categoryId", "priority", "archived", "hasLink", "linkState", "text"] as const;
const LIST_FIELDS = [...FILTER_FIELDS, "limit", "token", "offset"] as const;
const OFFSET_FIX = "Start without offset, then follow nextOffset with the token.";

export type ArchivedMode = (typeof ARCHIVED_MODES)[number];
export type PriorityFilter = MindStreamPriority | "none";

/** Raw input from any caller: every field is checked by `listNotes`. */
export interface ListNotesInput {
  status?: unknown;
  typeId?: unknown;
  categoryId?: unknown;
  priority?: unknown;
  archived?: unknown;
  hasLink?: unknown;
  linkState?: unknown;
  text?: unknown;
  limit?: unknown;
  token?: unknown;
  offset?: unknown;
}

/** The filter values every page of a list repeats once, instead of in each entry (file `06` L3). */
export interface ListFixed {
  typeId?: string;
  categoryId?: string;
  /** Only when exactly one status was sent. */
  status?: MindStreamStatus;
}

/** An entry of `list_notes` (file `06` L5): the `get_note` Summary without the fields that `fixed` holds. */
export type ListEntry = Omit<NoteSummaryShape, "status" | "typeId" | "categoryId"> & Partial<Pick<NoteSummaryShape, "status" | "typeId" | "categoryId">>;

/** The paging fields of a list page (file `01` E3, file `11` F2). */
export interface ListPaging {
  total: number;
  returned: number;
  offset: number;
  /** The first position this page did not consume, or `null` when nothing is left. */
  nextOffset: number | null;
  /** `null` when one page holds the whole list (no snapshot is kept). */
  token: string | null;
  /** Whole seconds the snapshot lives at most; only with a token. */
  expiresIn?: number;
}

/** One page of `list_notes` (file `11` § 0.4). */
export interface NoteListPage extends ListPaging {
  notes: ListEntry[];
  fixed?: ListFixed;
  /** `{id: label}` for the types of the entries on this page. */
  types: Record<string, string>;
  /** `{id: label}` for the categories of the entries on this page. */
  categories: Record<string, string>;
}

/** The picture `list_notes` takes at page 1: entries in their final form and the labels as they were then. */
interface NotesPicture {
  entries: readonly ListEntry[];
  /** The type and category of each entry, in the same order (an entry leaves out what `fixed` holds). */
  refs: readonly { typeId: string; categoryId: string }[];
  fixed?: ListFixed;
  typeLabels: Readonly<Record<string, string>>;
  categoryLabels: Readonly<Record<string, string>>;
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

export interface TypeRow {
  id: string;
  label: string;
  /** Notes of this type, archived ones included. */
  noteCount: number;
  /** Only when set. */
  icon?: string;
}

export interface CategoryRow {
  id: string;
  label: string;
  /** Notes in this category, archived ones included. */
  noteCount: number;
  /** Only on the built-in category. */
  isDefault?: true;
  /** Only when set. */
  defaultTypeId?: string;
}

/** One page of `list_types_and_categories` (file `06` X3): the types, then the categories, as one sequence of rows. */
export interface CatalogPage extends ListPaging {
  types: TypeRow[];
  categories: CategoryRow[];
}

type CatalogRow = { list: "types"; row: TypeRow } | { list: "categories"; row: CategoryRow };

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
  /** The clock of the list snapshots; tests pass their own. */
  clock?: Clock;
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

/** A filter id, case-folded and checked like every id a caller sends (file `04` I3, I6). Whether it exists is checked after every input check (file `06` X1). */
function cleanId(raw: unknown, kind: "type" | "category"): string {
  return checkedId(kind, raw);
}

/** The arguments of a list call as an object, refused when it is not one or names a field the tool does not take. */
function listInput(raw: unknown, fields: readonly string[], tool: ListTool): Record<string, unknown> {
  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) {
    throw invalid("the arguments must be an object", `Send the arguments of ${tool} as an object.`);
  }
  const input = (raw ?? {}) as Record<string, unknown>;
  const unknownFields = Object.keys(input).filter((key) => !fields.includes(key));
  if (unknownFields.length) {
    throw invalid(`unknown arguments: ${unknownFields.slice(0, 3).map(quoted).join(", ")}`, `Use only: ${fields.join(", ")}.`);
  }
  return input;
}

/** The `offset` of a list call: a safe whole number of 0 or more, and above 0 only with a token (file `06` L1 step 2). */
function listOffset(raw: unknown, token: string | undefined): number {
  const offset = raw === undefined ? 0 : cleanSafeInteger(raw, "offset", 0, OFFSET_FIX);
  if (offset > 0 && token === undefined) {
    throw invalid("offset above 0 needs the token of the list's first page", OFFSET_FIX);
  }
  return offset;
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

function cleanFilter(input: Record<string, unknown>): CleanFilter {
  const clean: CleanFilter = { archived: "exclude" };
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
  return clean;
}

/** Position of a priority in the sort order: critical first, unassigned last. */
function priorityRank(priority: MindStreamPriority | undefined): number {
  return priority ? PRIORITIES.indexOf(priority) : PRIORITIES.length;
}

/** True when a note passes every field of the filter. */
function matches(note: MindStreamItem, f: CleanFilter): boolean {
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
}

/** The `fixed` echo of a filter (file `06` L3), or `undefined` when no such field was sent. */
function fixedOf(f: CleanFilter): ListFixed | undefined {
  const fixed: ListFixed = {};
  if (f.typeId !== undefined) {
    fixed.typeId = f.typeId;
  }
  if (f.categoryId !== undefined) {
    fixed.categoryId = f.categoryId;
  }
  if (f.status?.length === 1) {
    fixed.status = f.status[0];
  }
  return Object.keys(fixed).length ? fixed : undefined;
}

/**
 * A list entry of a note (file `06` L5): a new plain object, the Summary's fields in the Summary's
 * order, without what `fixed` holds. It is built without those fields, never by deleting them: a
 * `delete` turns the object into a slower, about 3 times larger dictionary (FACT-56), and a
 * snapshot keeps every entry.
 */
function listEntry(note: MindStreamItem, fixed: ListFixed | undefined): ListEntry {
  const s = noteSummaryShape(note);
  return {
    id: s.id,
    rev: s.rev,
    title: s.title,
    ...(fixed?.status === undefined ? { status: s.status } : {}),
    ...(s.priority !== undefined ? { priority: s.priority } : {}),
    ...(fixed?.typeId === undefined ? { typeId: s.typeId } : {}),
    ...(fixed?.categoryId === undefined ? { categoryId: s.categoryId } : {}),
    ...(s.archived !== undefined ? { archived: s.archived } : {}),
    descriptionLength: s.descriptionLength,
    ...(s.taskCounts !== undefined ? { taskCounts: s.taskCounts } : {}),
    ...(s.linkState !== undefined ? { linkState: s.linkState } : {}),
  };
}

/** A page as the reply measure takes it: a plain object of plain fields. */
function asData(page: object): ToolData {
  return { ...page } as ToolData;
}

/** The paging fields of a page of `count` rows from `offset` out of `total`. */
function paging(total: number, offset: number, count: number, token: string | null, expiresIn: number): ListPaging {
  return { total, returned: count, offset, nextOffset: offset + count < total ? offset + count : null, token, ...(token !== null ? { expiresIn } : {}) };
}

/** A page of `list_notes`: `count` entries from `offset`, with the labels of the types and categories on that page only (file `06` L4). */
function notesPage(picture: NotesPicture, offset: number, count: number, token: string | null, expiresIn: number): NoteListPage {
  const types: Record<string, string> = {};
  const categories: Record<string, string> = {};
  for (const ref of picture.refs.slice(offset, offset + count)) {
    types[ref.typeId] = picture.typeLabels[ref.typeId];
    categories[ref.categoryId] = picture.categoryLabels[ref.categoryId];
  }
  return {
    notes: picture.entries.slice(offset, offset + count),
    ...paging(picture.entries.length, offset, count, token, expiresIn),
    ...(picture.fixed ? { fixed: picture.fixed } : {}),
    types,
    categories,
  };
}

/** A page of `list_types_and_categories`: `count` rows from `offset`, split back into types and categories. */
function catalogPage(rows: readonly CatalogRow[], offset: number, count: number, token: string | null, expiresIn: number): CatalogPage {
  const types: TypeRow[] = [];
  const categories: CategoryRow[] = [];
  for (const entry of rows.slice(offset, offset + count)) {
    if (entry.list === "types") {
      types.push(entry.row);
    } else {
      categories.push(entry.row);
    }
  }
  return { types, categories, ...paging(rows.length, offset, count, token, expiresIn) };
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
  /** The list snapshots of this window (file `06` L1, X2), counted apart from the page objects (file `13` K8). */
  readonly lists: ListSnapshots;

  constructor(private readonly deps: NotesQueryDeps) {
    this.lists = new ListSnapshots(deps.clock);
  }

  /** A client's reply budget changed (`mindstream.mcp.replyBudget`): every page object is dropped (file `05` N8); the list snapshots stay. */
  budgetChanged(): void {
    this.pages.clear();
  }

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

  /**
   * One page of the notes that match a filter, most important first (priority, then the latest
   * change), cut under the request's reply budget (file `06` L1 to L6, X1). Page 1 (no token) takes
   * the picture; a snapshot is kept only when the list needs more than one page, and its token reads
   * the next pages. The checks run in the order of L1: the input (all `INVALID_INPUT`), an unknown
   * filter id (`NOT_FOUND`), the token and its time (`LIST_EXPIRED`), `offset` above `total`, then
   * the page. Only a returned page renews the snapshot.
   */
  listNotes(raw: ListNotesInput | undefined, replyBytes: number): NoteListPage {
    const input = listInput(raw, LIST_FIELDS, "list_notes");
    const token = checkedToken(input.token, "list_notes");
    if (token !== undefined) {
      const sent = FILTER_FIELDS.filter((key) => input[key] !== undefined);
      if (sent.length) {
        throw invalid(
          `a filter cannot be sent with a token (${sent.join(", ")})`,
          "Send only token, offset and limit to read the next pages; to change the filter, call list_notes again without a token."
        );
      }
    }
    const offset = listOffset(input.offset, token);
    const pageMax = listPageMax(replyBytes);
    const limit = input.limit === undefined ? pageMax : cleanInteger(input.limit, "limit", 1, pageMax);
    const filter = token === undefined ? cleanFilter(input) : undefined;
    this.refresh();
    const now = this.lists.clock();
    if (token !== undefined) {
      return this.nextPage<NotesPicture, NoteListPage>(token, "list_notes", offset, now, (picture) => picture.entries.length, limit, replyBytes, notesPage);
    }
    const picture = this.takeNotesPicture(filter as CleanFilter, input);
    return this.firstPage("list_notes", picture, picture.entries.length, limit, replyBytes, now, notesPage);
  }

  /** The picture of page 1: the matching notes as entries, with the labels they use as they are now. */
  private takeNotesPicture(f: CleanFilter, input: Record<string, unknown>): NotesPicture {
    const { items, types, categories } = this.deps;
    if (f.typeId !== undefined && !types.get(f.typeId)) {
      throw idNotFound("type", input.typeId);
    }
    if (f.categoryId !== undefined && !categories.get(f.categoryId)) {
      throw idNotFound("category", input.categoryId);
    }
    const fixed = fixedOf(f);
    const notes = items
      .list(true)
      .filter((note) => matches(note, f))
      .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || b.updatedAt.localeCompare(a.updatedAt));
    const typeLabels: Record<string, string> = {};
    const categoryLabels: Record<string, string> = {};
    for (const note of notes) {
      typeLabels[note.typeId] ??= types.label(note.typeId);
      categoryLabels[note.categoryId] ??= categories.label(note.categoryId);
    }
    return {
      entries: notes.map((note) => listEntry(note, fixed)),
      refs: notes.map((note) => ({ typeId: note.typeId, categoryId: note.categoryId })),
      fixed,
      typeLabels,
      categoryLabels,
    };
  }

  /**
   * Page 1 of a list: the whole list with `token: null` when it fits one page; otherwise a snapshot
   * is kept and its first page is cut with the real token and `expiresIn`. A refused page 1 keeps no
   * snapshot.
   */
  private firstPage<P, R>(
    tool: ListTool,
    picture: P,
    total: number,
    limit: number,
    replyBytes: number,
    now: number,
    page: (picture: P, offset: number, count: number, token: string | null, expiresIn: number) => R & ListPaging
  ): R {
    if (total <= limit) {
      const whole = page(picture, 0, total, null, 0);
      if (fitsReply(asData(whole), replyBytes)) {
        return whole;
      }
    }
    const snapshot = this.lists.create(tool, picture, now);
    try {
      const expiresIn = expiresInOf(snapshot, now);
      const count = rowsThatFit(Math.min(limit, total), replyBytes, (n) => asData(page(picture, 0, n, snapshot.token, expiresIn)));
      this.lists.touch(snapshot, now);
      return page(picture, 0, count, snapshot.token, expiresIn);
    } catch (err) {
      this.lists.remove(snapshot);
      throw err;
    }
  }

  /** A later page of a kept snapshot (file `06` L1 steps 3 to 6). */
  private nextPage<P, R>(
    token: string,
    tool: ListTool,
    offset: number,
    now: number,
    totalOf: (picture: P) => number,
    limit: number,
    replyBytes: number,
    page: (picture: P, offset: number, count: number, token: string | null, expiresIn: number) => R & ListPaging
  ): R {
    const snapshot: ListSnapshot<P> = this.lists.take<P>(token, tool, now);
    const total = totalOf(snapshot.picture);
    if (offset > total) {
      throw invalid(`offset ${offset} is above the ${total} entries of this list`, `Send an offset from 0 to ${total}, as nextOffset gives it.`);
    }
    const expiresIn = expiresInOf(snapshot, now);
    const count = rowsThatFit(Math.min(limit, total - offset), replyBytes, (n) => asData(page(snapshot.picture, offset, n, token, expiresIn)));
    this.lists.touch(snapshot, now);
    return page(snapshot.picture, offset, count, token, expiresIn);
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

  /**
   * One page of the types, then the categories, as one sequence of whole rows under the request's
   * budget (file `06` X3): the same snapshots, timers and checks as `listNotes`, with no filter and no
   * `limit`.
   */
  listTypesAndCategories(raw: { token?: unknown; offset?: unknown } | undefined, replyBytes: number): CatalogPage {
    const input = listInput(raw, ["token", "offset"], "list_types_and_categories");
    const token = checkedToken(input.token, "list_types_and_categories");
    const offset = listOffset(input.offset, token);
    this.refresh();
    const now = this.lists.clock();
    const all = Number.MAX_SAFE_INTEGER;
    if (token !== undefined) {
      return this.nextPage<readonly CatalogRow[], CatalogPage>(token, "list_types_and_categories", offset, now, (rows) => rows.length, all, replyBytes, catalogPage);
    }
    const { types, categories } = this.deps;
    const rows: CatalogRow[] = [
      ...types.list().map((t): CatalogRow => ({ list: "types", row: { id: t.id, label: t.label, noteCount: types.countItems(t.id), ...(t.icon ? { icon: t.icon } : {}) } })),
      ...categories.list().map((c): CatalogRow => ({
        list: "categories",
        row: {
          id: c.id,
          label: c.label,
          noteCount: categories.countItems(c.id),
          ...(c.isDefault === true ? { isDefault: true as const } : {}),
          ...(c.defaultTypeId ? { defaultTypeId: c.defaultTypeId } : {}),
        },
      })),
    ];
    return this.firstPage("list_types_and_categories", rows, rows.length, all, replyBytes, now, catalogPage);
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
      agentRulesVersion: AGENT_RULES_VERSION,
    };
  }
}
