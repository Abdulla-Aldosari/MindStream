/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "fs";
import * as path from "path";
import { DATA_VERSION, GENERAL_CATEGORY_ID, MindStreamCategoryDef, MindStreamData, MindStreamItem, MindStreamTypeDef } from "./models";
import { isPriority } from "./priority";
import { normalizeStoredLink } from "./linkResolver";
import { normalizeStoredTasks } from "./tasks";
import { newIds, newWorkspaceId, takenTypeIds } from "./ids";
import { nowIso } from "./util";
import { normalizeWorkPauseNote } from "./workPause";
import { assignRevs, loadedRev, reconcileRevs, snapshotNotes } from "./revision";
import { describeDataFault, findDataFault, findRepeatedKey } from "./dataValidator";

/** Standalone type that makes it easy to test the layer without depending on vscode. */
export interface StorageBackend {
  /** The file text, or `null` when no file exists. Throws when a file exists but cannot be read. */
  load(): string | null;
  save(text: string): void;
}

/** Shown to the user in every storage message. */
export const DATA_FILE_LABEL = ".vscode/mindstream.data.json";

/**
 * Why the data file cannot be used. While a problem is set, every save is
 * refused, so a file that could not be read or understood is never replaced.
 */
export interface StorageProblem {
  kind: "unreadable" | "invalid" | "newer";
  /** What is wrong, as a full sentence. */
  message: string;
  /** How the user resolves it, as a full sentence. */
  howToFix: string;
  /** Kind `newer` only: the data version the file was written with. */
  fileVersion?: number;
}

export type StorageErrorCode = "STORAGE_BLOCKED" | "WRITE_FAILED";

/** A storage refusal worded for an automated caller: the reason and one next step, never the data file's name, its path, or anything read from it. */
export interface AgentRefusal {
  message: string;
  fix: string;
}

/**
 * Thrown by `saveData()` when nothing could be saved. Its message is complete
 * and safe to show as is, to the user or to an automated caller: it states the
 * reason, that nothing was changed, and how to resolve it.
 */
export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message: string,
    /** The same refusal worded for an automated caller: it never names the data file, its path, or its content. */
    readonly agentRefusal?: AgentRefusal
  ) {
    super(message);
    this.name = "StorageError";
  }
}

/** True when a workspace-relative path (with / separators) is the notes data file: no code link or code excerpt may use it. */
export function isDataFilePath(relPath: string): boolean {
  return relPath.toLowerCase() === DATA_FILE_LABEL;
}

/** What an automated caller is told when a refusal carries no wording of its own. */
export const GENERIC_AGENT_STORAGE_REFUSAL: AgentRefusal = {
  message: "MindStream cannot save its notes right now.",
  fix: "Tell the user: MindStream shows the reason and the fix in its sidebar. Do not look for the stored notes yourself; use the MindStream tools only.",
};

/** Errors a rename gets while another process briefly holds the target (antivirus, indexer, file watcher on Windows). */
const TRANSIENT_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

/** Blocks the thread for `ms` milliseconds (saving is synchronous). */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Renames `from` over `to`, retrying a few times with a growing pause when the
 * failure is one that another process causes for a moment. Any other error, and
 * the last transient one, is thrown so the caller leaves nothing behind.
 */
export function renameWithRetry(from: string, to: string, rename: (from: string, to: string) => void = fs.renameSync, sleep: (ms: number) => void = sleepSync, attempts = 5): void {
  for (let attempt = 1; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= attempts || !code || !TRANSIENT_RENAME_CODES.has(code)) {
        throw err;
      }
      sleep(attempt * 20);
    }
  }
}

export interface SaveOptions {
  /**
   * Import JSON: a note whose linked file or lines differ also counts as changed. Without it a link
   * difference never raises `rev`, because only link tracking moves a link in this window.
   */
  linkChangesCount?: boolean;
}

/** Generic interface for reading/writing MindStream data. */
export interface IStorage {
  getData(): MindStreamData;
  /**
   * Persists `data`. Throws a `StorageError` when it cannot: the file is then
   * untouched and the in-memory data is restored to the last saved state, so a
   * caller that mutated `getData()` in place changes nothing either.
   *
   * Sets every note's `rev` first, from the notes as last saved (`assignRevs`):
   * whatever `rev` the caller left on a note is ignored. A `rev` that cannot rise
   * refuses the save with `WRITE_FAILED`.
   */
  saveData(data: MindStreamData, options?: SaveOptions): void;
  /**
   * Re-reads the backend and, only if its content differs from what this
   * instance itself last wrote (i.e. the change came from outside this
   * instance), replaces the in-memory data with the freshly parsed/
   * normalized version. Returns whether the data or the problem state changed.
   */
  reloadIfExternal(): boolean;
  /** The current reason saving is refused, or `undefined` when saving works. */
  getProblem(): StorageProblem | undefined;
  /**
   * True when the data file already holds the `workspaceID` that `getData()` carries: read from the
   * file at the last load, or written by a save since. False while the file is missing or has none.
   */
  isWorkspaceIdStored(): boolean;
}

/**
 * The types a new project starts with, most used first. "General" must stay
 * first: it is the type a note gets when nothing else picks one (the first type
 * of the list, see `NotesService.defaultTypeId` and `resolveCategoryDefaultTypeId`).
 * Only new data files (or files with no types) get this list; existing projects keep theirs.
 */
export const DEFAULT_TYPES: Omit<MindStreamTypeDef, "id" | "createdAt">[] = [
  { label: "General", icon: "note" },
  { label: "Task", icon: "tasklist" },
  { label: "Issue", icon: "issues" },
  { label: "Idea", icon: "lightbulb" },
  { label: "Feature", icon: "star" },
  { label: "Plan", icon: "list-ordered" },
  { label: "Refactor", icon: "sync" },
  { label: "Question", icon: "question" },
  { label: "Docs", icon: "book" },
  { label: "Test", icon: "beaker" },
  { label: "Resource", icon: "link" },
];

/** The built-in default category. */
export const DEFAULT_CATEGORIES: Omit<MindStreamCategoryDef, "createdAt">[] = [{ id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0 }];

/** The default types with new ids, distinct from each other and from `taken` (the type ids the data still references). */
function createDefaultTypes(taken: ReadonlySet<string> = new Set()): MindStreamTypeDef[] {
  const ids = newIds(DEFAULT_TYPES.length, taken);
  return DEFAULT_TYPES.map((t, i) => ({ ...t, id: ids[i], createdAt: nowIso() }));
}

/** Creates the empty default structure with the ready-made default types and a new `workspaceID` (in memory only). */
export function createEmptyData(): MindStreamData {
  return {
    version: DATA_VERSION,
    workspaceID: newWorkspaceId(),
    types: createDefaultTypes(),
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c, createdAt: nowIso() })),
    items: [],
  };
}

/**
 * Normalizes an incomplete or hand-edited structure into a valid one. Keys this
 * version does not know (at the top of the file, on a note, a type, a category,
 * a task or a link) are kept as they are: they come from a newer MindStream
 * that shares the file, and saving must never delete them.
 *
 * Loading and Import JSON run the storage gate (`findDataFault`) first, so a
 * supplied value that is wrong never reaches this function: on that data it
 * only fills the defaults of absent fields and repairs nothing.
 */
export function normalizeData(raw: unknown): MindStreamData {
  if (!raw || typeof raw !== "object") {
    return createEmptyData();
  }
  // The Work Pause note is rebuilt below so that it stays the last key; `version` and `workspaceID` open the file.
  const { workPauseNote: rawWorkPauseNote, version: rawVersion, workspaceID: rawWorkspaceID, ...obj } = raw as Partial<MindStreamData>;
  let categories = Array.isArray(obj.categories) ? obj.categories : [];
  const allItems = Array.isArray(obj.items) ? obj.items : [];
  // A project always has at least one type (the note editor cannot save without one).
  // New type ids avoid every type id the notes and categories still reference.
  const types = Array.isArray(obj.types) && obj.types.length > 0 ? obj.types : createDefaultTypes(takenTypeIds({ items: allItems, categories }));
  // A missing project id is created here, in memory: a reload never saves it, the first save writes it.
  // A present value is kept as written.
  const workspaceID = rawWorkspaceID === undefined ? newWorkspaceId() : rawWorkspaceID;

  // Ensure the built-in "General" category always exists.
  if (!categories.some((c) => c.id === GENERAL_CATEGORY_ID)) {
    categories = [{ id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: nowIso() }, ...categories];
  }

  // Drop any item missing its required category id.
  const items = allItems.filter((it) => typeof it.categoryId === "string");

  for (const it of items) {
    if (typeof it.archived !== "boolean") {
      it.archived = false;
    }
    // A missing or unusable revision token starts at 1 (an import's tokens are replaced at its save).
    it.rev = loadedRev(it.rev);
    // An unknown priority (hand-edited file, newer format) is dropped rather
    // than guessed, so the note reads as unassigned. A missing key is never added.
    if ("priority" in it && !isPriority(it.priority)) {
      delete it.priority;
    }
    // An invalid or out-of-workspace link is dropped; a valid one is rebuilt clean.
    if ("link" in it) {
      const link = normalizeStoredLink(it.link);
      if (link) {
        it.link = link;
      } else {
        delete it.link;
      }
    }
    // Tasks are cleaned entry by entry; an empty or invalid list removes the key.
    if ("tasks" in it) {
      const tasks = normalizeStoredTasks(it.tasks);
      if (tasks) {
        it.tasks = tasks;
      } else {
        delete it.tasks;
      }
    }
  }
  const workPauseNote = normalizeWorkPauseNote(rawWorkPauseNote);
  return {
    version: typeof rawVersion === "number" ? rawVersion : DATA_VERSION,
    workspaceID,
    // The other keys keep the file's order.
    ...obj,
    types,
    categories,
    items,
    // Last key of the file; never added when absent.
    ...(workPauseNote ? { workPauseNote } : {}),
  };
}

function errorDetail(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\.+$/, "");
}

export function unreadableProblem(err: unknown): StorageProblem {
  return {
    kind: "unreadable",
    message: `MindStream cannot read its data file (${DATA_FILE_LABEL}): ${errorDetail(err)}.`,
    howToFix: `Close any program that may be locking the file, then return to VS Code or run "MindStream: Refresh".`,
  };
}

function invalidProblem(detail: string): StorageProblem {
  return {
    kind: "invalid",
    message: `MindStream's data file (${DATA_FILE_LABEL}) is not valid: ${detail}.`,
    howToFix: "Fix or restore the file (for example from Git). MindStream reloads it as soon as it changes.",
  };
}

/** The data file was written by a newer MindStream: it is never read or overwritten by this version. */
export function newerProblem(version: number): StorageProblem {
  return {
    kind: "newer",
    message: `MindStream's data file (${DATA_FILE_LABEL}) was written by a newer version of MindStream (data version ${version}; this version reads up to ${DATA_VERSION}).`,
    howToFix: `Update MindStream to the latest version, or move ${DATA_FILE_LABEL} to a safe place to start over with a new file.`,
    fileVersion: version,
  };
}

/**
 * True when this problem stops the workspace (a data file from a newer MindStream, or one that breaks an
 * official limit or format): the sidebar shows only the notice of `dataFileLock.ts`, and every MCP tool,
 * reads included, refuses. A file that cannot be read for a moment only turns saving off.
 */
export function isStoppedBy(problem: StorageProblem | undefined): problem is StorageProblem {
  return problem?.kind === "newer" || problem?.kind === "invalid";
}

/** The `STORAGE_BLOCKED` refusal of `problem`, for a write or (while stopped) for any call. */
export function storageBlocked(problem: StorageProblem): StorageError {
  return new StorageError("STORAGE_BLOCKED", blockedSaveMessage(problem), blockedSaveAgentRefusal(problem));
}

/** The message of a save refused because of `problem`. */
export function blockedSaveMessage(problem: StorageProblem): string {
  return `Not saved: ${problem.message} Nothing was changed. ${problem.howToFix}`;
}

/** The message of a save that failed while writing. */
export function writeFailedMessage(err: unknown): string {
  return `Not saved: MindStream could not write its data file (${DATA_FILE_LABEL}): ${errorDetail(err)}. Nothing was changed. Check that the folder is writable and the disk has free space, then try again.`;
}

/** The message of a save that failed while turning the notes into text. */
export function serializeFailedMessage(err: unknown): string {
  return `Not saved: MindStream could not turn the notes into text (${errorDetail(err)}). Nothing was changed. Delete or shorten some notes, then try again.`;
}

/** The message of a save refused because a note's `rev` cannot rise any more (it is at the largest safe integer). */
export function revOverflowMessage(title: string): string {
  return `Not saved: the note "${title}" has reached the largest change count (rev) MindStream can store. Nothing was changed. Copy its content into a new note and delete this one.`;
}

/** The message of a save refused because the data about to be written breaks an official limit or format (`findDataFault`). */
export function candidateRefusedMessage(detail: string): string {
  return `Not saved: the change would break a rule of MindStream's stored notes (${detail}). Nothing was changed. Undo the last change, or report this as a MindStream bug if it keeps happening.`;
}

/** The refusal of a save whose data would break an official limit or format, worded for an automated caller (no detail). */
export const CANDIDATE_REFUSED_AGENT_REFUSAL: AgentRefusal = {
  message: "MindStream refused to save: the result would break a rule of its stored notes.",
  fix: "Tell the user; do not retry the same change.",
};

/** The refusal of a save whose note `rev` cannot rise any more, worded for an automated caller. */
export const REV_OVERFLOW_AGENT_REFUSAL: AgentRefusal = {
  message: "MindStream cannot count another change of this note: its rev is at the largest value it can store.",
  fix: "Tell the user; do not retry.",
};

const FIX_IN_SIDEBAR = "the reason and the fix are shown in the MindStream sidebar.";

/**
 * The refusal of a save because of `problem`, worded for an automated caller: the kind of problem and what to tell
 * the user, never the data file's name, its path, or anything read from it (not even its data version).
 */
export function blockedSaveAgentRefusal(problem: StorageProblem): AgentRefusal {
  const head = "Saving is turned off in MindStream:";
  switch (problem.kind) {
    case "unreadable":
      return { message: `${head} it cannot read its stored notes right now.`, fix: `Tell the user: ${FIX_IN_SIDEBAR} Try again only after the user says it is fixed.` };
    case "invalid":
      return {
        message: `${head} the stored notes are not valid.`,
        fix: `Tell the user to fix them: ${FIX_IN_SIDEBAR} MindStream reloads them by itself once they are fixed, so do not try to repair them yourself, and do not retry before then.`,
      };
    case "newer":
      return { message: `${head} the stored notes were written by a newer version of MindStream.`, fix: "Tell the user to update MindStream; do not retry before they have." };
  }
}

/** The refusal of a save that failed while turning the notes into text, worded for an automated caller. */
export const SERIALIZE_FAILED_AGENT_REFUSAL: AgentRefusal = {
  message: "MindStream could not turn the notes into text.",
  fix: "Ask the user to delete or shorten some notes, then try again.",
};

/** The text of an agent refusal as one string, for a reply that only reports a problem (`storageProblem`). */
export function agentRefusalText(refusal: AgentRefusal): string {
  return `${refusal.message} ${refusal.fix}`;
}

/** The refusal of a save that failed while writing, worded for an automated caller (only the system error code, never a path). */
export function writeFailedAgentRefusal(err: unknown): AgentRefusal {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  const detail = typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? ` (${code})` : "";
  return {
    message: `MindStream could not write its notes${detail}.`,
    fix: "Ask the user to check that the project folder is writable and the disk has free space, then try again.",
  };
}

/**
 * Where a JSON parse error is, as " (line L, column C)", or "" when the error does not say. The
 * parser's own message is never shown: some of its messages quote the text around the error.
 */
export function jsonErrorPlace(text: string, err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  const lineColumn = /\(line (\d+) column (\d+)\)/.exec(message);
  if (lineColumn) {
    return ` (line ${lineColumn[1]}, column ${lineColumn[2]})`;
  }
  const position = /at position (\d+)/.exec(message);
  return position ? placeAt(text, Number(position[1])) : "";
}

/** An offset of the text as " (line L, column C)". */
function placeAt(text: string, offset: number): string {
  const before = text.slice(0, offset).split("\n");
  return ` (line ${before.length}, column ${before[before.length - 1].length + 1})`;
}

/**
 * Parses raw backend text. No file and an empty file both mean a new project
 * (fresh default data). Anything that is not a JSON object is a problem, never
 * a reason to start over: replacing it would destroy the user's notes.
 */
export function parseDataText(raw: string | null): { data: MindStreamData; workspaceIdStored: boolean } | { problem: StorageProblem } {
  // A byte order mark (added by some editors) is not part of the JSON.
  const text = raw === null ? "" : raw.replace(/^\uFEFF/, "");
  if (text.trim() === "") {
    return { data: createEmptyData(), workspaceIdStored: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { problem: invalidProblem(`it is not valid JSON${jsonErrorPlace(text, err)}`) };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { problem: invalidProblem("it does not contain a MindStream data object") };
  }
  const record = parsed as Record<string, unknown>;
  // A newer file is not normalized: rebuilding it could drop what it holds.
  if (typeof record.version === "number" && record.version > DATA_VERSION) {
    return { problem: newerProblem(record.version) };
  }
  // `JSON.parse` kept only the last of two same keys, so what the first one held is already missing from `record`.
  const repeated = findRepeatedKey(text);
  if (repeated !== undefined) {
    return {
      problem: invalidProblem(
        `the same field is written twice in one entry${placeAt(text, repeated)}, so two notes may have become one, for example in a Git merge that kept both sides`
      ),
    };
  }
  // Checked as written, before `normalizeData` fills the defaults of absent fields: nothing is repaired.
  const fault = findDataFault(record);
  if (fault) {
    return { problem: invalidProblem(describeDataFault(fault)) };
  }
  // Read before normalizing, which creates a missing `workspaceID` in memory.
  const workspaceIdStored = record.workspaceID !== undefined;
  return { data: normalizeData(parsed), workspaceIdStored };
}

/**
 * The notification to show when the storage problem state changes, or
 * `undefined` when nothing needs to be said.
 */
export function describeStorageTransition(before: StorageProblem | undefined, after: StorageProblem | undefined): { level: "warning" | "info"; message: string } | undefined {
  // Compared by kind: a file being hand-edited fails with a new detail on every
  // save, which must not raise a new warning each time.
  if (after && after.kind !== before?.kind) {
    return {
      level: "warning",
      message: `MindStream: ${after.message} Saving is turned off until this is fixed, so the file is never overwritten. ${after.howToFix}`,
    };
  }
  if (before && !after) {
    return { level: "info", message: "MindStream: The data file can be read again. Saving is back on." };
  }
  return undefined;
}

/** Reads a file, returning `null` only when it does not exist. Any other failure is thrown. */
function readIfExists(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

/**
 * JSON-file based storage inside the workspace: `.vscode/mindstream.data.json`.
 * Writes happen safely (temporary file then rename) to avoid data corruption.
 *
 * A file that exists but cannot be read, or does not hold valid data, sets a
 * `StorageProblem`: the last good data stays in memory and every save is
 * refused until the file is fixed, so the user's notes are never replaced.
 */
export class StorageService implements IStorage {
  private data: MindStreamData;
  /** Raw text of the backend content as of the last successful load/save, used to
   *  detect whether a later `reloadIfExternal()` call sees a genuinely external
   *  change or just an echo of this instance's own write. */
  private lastKnownText: string | null = null;
  /** Serialized form of the data that matches the file; restored when a save fails. */
  private committedText: string;
  /** The notes of `committedText`, by id: what `rev` is counted from at the next save. */
  private committedNotes = new Map<string, MindStreamItem>();
  private problem: StorageProblem | undefined;
  /** See `isWorkspaceIdStored`. */
  private workspaceIdStored = false;

  private constructor(private readonly backend: StorageBackend) {
    this.data = createEmptyData();
    this.committedText = JSON.stringify(this.data);
    this.reloadIfExternal();
  }

  /** Creates a storage service bound to a given directory.
   *  Reads `.vscode/mindstream.data.json` inside it. */
  static forDir(dirPath: string): StorageService {
    const file = path.join(dirPath, ".vscode", "mindstream.data.json");
    return new StorageService({
      load: () => readIfExists(file),
      save: (text: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        try {
          fs.writeFileSync(tmp, text, "utf8");
          renameWithRetry(tmp, file);
        } catch (err) {
          // Leave nothing behind: the original file is untouched.
          fs.rmSync(tmp, { force: true });
          throw err;
        }
      },
    });
  }

  /** Creates a storage service from a given text (used in tests). */
  static fromText(initial: string | null): StorageService {
    return new StorageService({
      load: () => initial,
      save: () => {
        /* no-op for tests */
      },
    });
  }

  getData(): MindStreamData {
    return this.data;
  }

  getProblem(): StorageProblem | undefined {
    return this.problem;
  }

  isWorkspaceIdStored(): boolean {
    return this.workspaceIdStored;
  }

  saveData(data: MindStreamData, options: SaveOptions = {}): void {
    if (this.problem) {
      this.restore();
      throw new StorageError("STORAGE_BLOCKED", blockedSaveMessage(this.problem), blockedSaveAgentRefusal(this.problem));
    }
    const stuck = assignRevs(this.committedNotes, data.items, options.linkChangesCount === true);
    if (stuck) {
      this.restore();
      throw new StorageError("WRITE_FAILED", revOverflowMessage(stuck.title), REV_OVERFLOW_AGENT_REFUSAL);
    }
    // The candidate passes the load rules first, so a bug can never write a file the next load would refuse.
    const fault = findDataFault(data as unknown as Record<string, unknown>);
    if (fault) {
      this.restore();
      throw new StorageError("WRITE_FAILED", candidateRefusedMessage(describeDataFault(fault)), CANDIDATE_REFUSED_AGENT_REFUSAL);
    }
    // Turning the data into text can fail too (a value JSON cannot hold, or a text longer
    // than the engine allows). It must refuse like a failed write: memory restored, nothing saved.
    let text: string;
    try {
      text = JSON.stringify(data, null, 2);
    } catch (err) {
      this.restore();
      throw new StorageError("WRITE_FAILED", serializeFailedMessage(err), SERIALIZE_FAILED_AGENT_REFUSAL);
    }
    try {
      this.backend.save(text);
    } catch (err) {
      this.restore();
      throw new StorageError("WRITE_FAILED", writeFailedMessage(err), writeFailedAgentRefusal(err));
    }
    this.data = data;
    this.lastKnownText = text;
    this.committedText = text;
    this.committedNotes = snapshotNotes(data.items);
    this.workspaceIdStored = data.workspaceID !== undefined;
  }

  reloadIfExternal(): boolean {
    let raw: string | null;
    try {
      raw = this.backend.load();
    } catch (err) {
      return this.setProblem(unreadableProblem(err));
    }
    if (raw === null) {
      // No file (not created yet, or deleted): the data in memory is kept and
      // written by the next save, so deleting the file never wipes the notes.
      // When the deleted file was the broken one, saving works again.
      const hadProblem = this.problem !== undefined;
      this.problem = undefined;
      this.lastKnownText = null;
      this.workspaceIdStored = false;
      return hadProblem;
    }
    if (raw === this.lastKnownText) {
      // Identical to what this instance last read/wrote: either nothing
      // changed, or this is just an echo of our own write (e.g. a
      // FileSystemWatcher event firing for a save we just performed). The data
      // in memory matches it, so a problem left over (a file that was briefly
      // locked) is over.
      if (this.problem) {
        this.problem = undefined;
        return true;
      }
      return false;
    }
    const parsed = parseDataText(raw);
    if ("problem" in parsed) {
      // The last good data stays in memory; nothing is saved until this is fixed.
      return this.setProblem(parsed.problem);
    }
    // The raw text stays the echo check; the counters are brought in step before the data and the
    // rollback copy are set, so a failed save later restores the reconciled values. Nothing is saved.
    reconcileRevs(this.data.items, parsed.data.items);
    this.data = parsed.data;
    this.lastKnownText = raw;
    this.committedText = JSON.stringify(parsed.data);
    this.committedNotes = snapshotNotes(parsed.data.items);
    this.workspaceIdStored = parsed.workspaceIdStored;
    this.problem = undefined;
    return true;
  }

  /** Returns whether the problem differs from the current one. */
  private setProblem(problem: StorageProblem): boolean {
    const changed = problem.message !== this.problem?.message;
    this.problem = problem;
    return changed;
  }

  /** Puts the in-memory data back to the last saved (or loaded) state. */
  private restore(): void {
    this.data = JSON.parse(this.committedText) as MindStreamData;
  }
}
