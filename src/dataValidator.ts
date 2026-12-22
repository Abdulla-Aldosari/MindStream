/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ID_ALPHABET, ID_LENGTH, idFault } from "./ids";
import { MINDSTREAM_STATUSES, isStatus } from "./models";
import { PRIORITIES, isPriority } from "./priority";
import { LINK_STATES, MAX_ANCHOR_LINES, MAX_LINE_CHARS, isSafeRelativePath, normalizeLine } from "./linkResolver";
import { ICON_PATTERN, MAX_ICON, MAX_LABEL, MAX_NOTE_DESCRIPTION, MAX_NOTE_TITLE, MAX_TASKS, foldLabel, oneLine } from "./noteInput";
import { MAX_TASK_TITLE } from "./tasks";
import { MAX_WORK_PAUSE_TEXT } from "./workPause";
import { isStoredRev } from "./revision";

/**
 * The data gate: the first stored value that breaks an official limit or format, found before
 * anything is normalized. Pure (no `vscode`, no file access), so loading, Import JSON and every
 * save run the same rules.
 *
 * A stored value is valid when the input checks that write it would accept it unchanged: nothing
 * is cut, folded, dropped or repaired here or later. A field that is absent keeps its documented
 * default, and keys this version does not know (an `images` list, a newer field) are kept unread.
 */

/** Where a stored value breaks a rule, and which rule. It never holds the value itself. */
export interface DataFault {
  /** The collection, the entry (its number, and its ID when that ID is valid) and the field path. */
  where: string;
  /** The rule that failed: the length against the limit, or the expected format. */
  rule: string;
}

/** The fault as one phrase: "<where>: <rule>". */
export function describeDataFault(fault: DataFault): string {
  return `${fault.where}: ${fault.rule}`;
}

type Raw = Record<string, unknown>;

const ID_RULE_ALPHABET = "0-9 and a-z without i, l, o and u";

function isRecord(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function has(entry: Raw, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(entry, key) && entry[key] !== undefined;
}

function lengthRule(length: number, limit: number): string {
  return `it is ${length} characters long; the limit is ${limit}`;
}

/** Why a value is not a note, type or category id, or `undefined` when it is one. */
function idRule(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return "it must be an ID (text)";
  }
  switch (idFault(value)) {
    case "alphabet":
      return `it is not a valid ID: IDs use only ${ID_RULE_ALPHABET}`;
    case "length":
      return `it is not a valid ID: IDs are ${ID_LENGTH} characters, and this has ${value.length}`;
    case "check":
      return "it is not a valid ID: its last character does not match the first seven";
    default:
      return undefined;
  }
}

/** True when `value` is a `workspaceID`: 8 alphabet characters, no check character. */
export function isWorkspaceIdFormat(value: unknown): value is string {
  return typeof value === "string" && value.length === ID_LENGTH && [...value].every((ch) => ID_ALPHABET.includes(ch));
}

/** "note 3 in "items" (ID "k7m2qx0m")": the id is named only when it is valid, so a bad id is never repeated. */
function entryName(what: string, collection: string, index: number, entry: unknown): string {
  const id = isRecord(entry) ? entry.id : undefined;
  const named = idRule(id) === undefined ? ` (ID "${id as string}")` : "";
  return `${what} ${index + 1} in "${collection}"${named}`;
}

function at(entry: string, field: string): string {
  return `${entry}, field "${field}"`;
}

/** A required or optional one-line text: one line, no outer spaces, not empty, at most `limit`. */
function oneLineTextRule(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") {
    return "it must be text";
  }
  if (value.trim() === "") {
    return "it must not be empty";
  }
  if (oneLine(value) !== value) {
    return "it must be one line, with no spaces at its start or end";
  }
  return value.length > limit ? lengthRule(value.length, limit) : undefined;
}

function labelRule(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return "it must be text";
  }
  if (value.trim() === "") {
    return "it must not be empty";
  }
  if (foldLabel(value) !== value) {
    return "it must be one line, with single spaces and no spaces at its start or end";
  }
  return value.length > MAX_LABEL ? lengthRule(value.length, MAX_LABEL) : undefined;
}

/** An anchor line as link tracking stores it: no outer spaces, at most `MAX_LINE_CHARS`. */
function anchorLineRule(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return "it must be text";
  }
  if (value.length > MAX_LINE_CHARS) {
    return lengthRule(value.length, MAX_LINE_CHARS);
  }
  return normalizeLine(value) === value ? undefined : "it must have no spaces at its start or end";
}

function anchorLinesFault(value: unknown, where: string): DataFault | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ANCHOR_LINES) {
    return { where, rule: `it must be a list of 1 to ${MAX_ANCHOR_LINES} lines` };
  }
  for (const [i, line] of value.entries()) {
    const rule = anchorLineRule(line);
    if (rule) {
      return { where: `${where}, line ${i + 1}`, rule };
    }
  }
  return undefined;
}

function linkFault(link: unknown, entry: string): DataFault | undefined {
  if (!isRecord(link)) {
    return { where: at(entry, "link"), rule: "it must be an object" };
  }
  if (!isSafeRelativePath(link.filePath)) {
    return { where: at(entry, "link.filePath"), rule: "it must be a path inside the project, with / separators" };
  }
  if (!Number.isInteger(link.lineStart) || (link.lineStart as number) < 1) {
    return { where: at(entry, "link.lineStart"), rule: "it must be a whole number of 1 or more" };
  }
  if (has(link, "lineEnd") && (!Number.isInteger(link.lineEnd) || (link.lineEnd as number) <= (link.lineStart as number))) {
    return { where: at(entry, "link.lineEnd"), rule: "it must be a whole number above lineStart" };
  }
  if (has(link, "state") && !(LINK_STATES as readonly unknown[]).includes(link.state)) {
    return { where: at(entry, "link.state"), rule: `it must be one of: ${LINK_STATES.join(", ")}` };
  }
  if (!has(link, "anchor")) {
    return undefined;
  }
  const anchor = link.anchor;
  if (!isRecord(anchor)) {
    return { where: at(entry, "link.anchor"), rule: "it must be an object" };
  }
  const text = anchorLinesFault(anchor.text, at(entry, "link.anchor.text"));
  if (text) {
    return text;
  }
  for (const key of ["before", "after"]) {
    if (has(anchor, key)) {
      const rule = anchorLineRule(anchor[key]);
      if (rule) {
        return { where: at(entry, `link.anchor.${key}`), rule };
      }
    }
  }
  return has(anchor, "endText") ? anchorLinesFault(anchor.endText, at(entry, "link.anchor.endText")) : undefined;
}

function tasksFault(tasks: unknown, entry: string): DataFault | undefined {
  if (!Array.isArray(tasks)) {
    return { where: at(entry, "tasks"), rule: "it must be a list" };
  }
  if (tasks.length > MAX_TASKS) {
    return { where: at(entry, "tasks"), rule: `it holds ${tasks.length} tasks; the limit is ${MAX_TASKS}` };
  }
  for (const [i, task] of tasks.entries()) {
    const where = `${entry}, task ${i + 1}`;
    if (!isRecord(task)) {
      return { where, rule: "it must be an object" };
    }
    const title = oneLineTextRule(task.title, MAX_TASK_TITLE);
    if (title) {
      return { where: `${where}, field "title"`, rule: title };
    }
    if (has(task, "completed") && typeof task.completed !== "boolean") {
      return { where: `${where}, field "completed"`, rule: "it must be true or false" };
    }
  }
  return undefined;
}

function noteFault(note: unknown, index: number, seen: Map<string, number>): DataFault | undefined {
  const entry = entryName("note", "items", index, note);
  if (!isRecord(note)) {
    return { where: entry, rule: "it must be an object" };
  }
  const idFaultRule = idRule(note.id);
  if (idFaultRule) {
    return { where: at(entry, "id"), rule: idFaultRule };
  }
  const first = seen.get(note.id as string);
  if (first !== undefined) {
    return { where: at(entry, "id"), rule: `note ${first + 1} has the same ID` };
  }
  seen.set(note.id as string, index);
  for (const key of ["typeId", "categoryId"]) {
    const rule = idRule(note[key]);
    if (rule) {
      return { where: at(entry, key), rule };
    }
  }
  const title = oneLineTextRule(note.title, MAX_NOTE_TITLE);
  if (title) {
    return { where: at(entry, "title"), rule: title };
  }
  if (has(note, "description")) {
    if (typeof note.description !== "string") {
      return { where: at(entry, "description"), rule: "it must be text" };
    }
    if (note.description.length > MAX_NOTE_DESCRIPTION) {
      return { where: at(entry, "description"), rule: lengthRule(note.description.length, MAX_NOTE_DESCRIPTION) };
    }
  }
  if (!isStatus(note.status)) {
    return { where: at(entry, "status"), rule: `it must be one of: ${MINDSTREAM_STATUSES.join(", ")}` };
  }
  if (has(note, "priority") && !isPriority(note.priority)) {
    return { where: at(entry, "priority"), rule: `it must be one of: ${PRIORITIES.join(", ")}` };
  }
  if (has(note, "archived") && typeof note.archived !== "boolean") {
    return { where: at(entry, "archived"), rule: "it must be true or false" };
  }
  if (has(note, "rev") && !isStoredRev(note.rev)) {
    return { where: at(entry, "rev"), rule: "it must be a whole number of 1 or more" };
  }
  if (has(note, "link")) {
    const fault = linkFault(note.link, entry);
    if (fault) {
      return fault;
    }
  }
  return has(note, "tasks") ? tasksFault(note.tasks, entry) : undefined;
}

function definitionFault(def: unknown, index: number, kind: "type" | "category", seen: Map<string, number>): DataFault | undefined {
  const collection = kind === "type" ? "types" : "categories";
  const entry = entryName(kind, collection, index, def);
  if (!isRecord(def)) {
    return { where: entry, rule: "it must be an object" };
  }
  const idFaultRule = idRule(def.id);
  if (idFaultRule) {
    return { where: at(entry, "id"), rule: idFaultRule };
  }
  const first = seen.get(def.id as string);
  if (first !== undefined) {
    return { where: at(entry, "id"), rule: `${kind} ${first + 1} has the same ID` };
  }
  seen.set(def.id as string, index);
  const label = labelRule(def.label);
  if (label) {
    return { where: at(entry, "label"), rule: label };
  }
  if (kind === "type" && has(def, "icon")) {
    const icon = def.icon;
    if (typeof icon !== "string" || !ICON_PATTERN.test(icon)) {
      return { where: at(entry, "icon"), rule: "it must be an icon name made of letters, digits and dashes" };
    }
    if (icon.length > MAX_ICON) {
      return { where: at(entry, "icon"), rule: lengthRule(icon.length, MAX_ICON) };
    }
  }
  if (kind === "category" && has(def, "defaultTypeId")) {
    const rule = idRule(def.defaultTypeId);
    if (rule) {
      return { where: at(entry, "defaultTypeId"), rule };
    }
  }
  return undefined;
}

function listFault(raw: Raw, key: string, check: (entry: unknown, index: number, seen: Map<string, number>) => DataFault | undefined): DataFault | undefined {
  if (!has(raw, key)) {
    return undefined;
  }
  const list = raw[key];
  if (!Array.isArray(list)) {
    return { where: `the top-level field "${key}"`, rule: "it must be a list" };
  }
  const seen = new Map<string, number>();
  for (const [index, entry] of list.entries()) {
    const fault = check(entry, index, seen);
    if (fault) {
      return fault;
    }
  }
  return undefined;
}

function workPauseFault(note: unknown): DataFault | undefined {
  const where = "the Work Pause note";
  if (!isRecord(note)) {
    return { where: `the top-level field "workPauseNote"`, rule: "it must be an object" };
  }
  if (has(note, "text")) {
    if (typeof note.text !== "string") {
      return { where: at(where, "text"), rule: "it must be text" };
    }
    if (note.text.length > MAX_WORK_PAUSE_TEXT) {
      return { where: at(where, "text"), rule: lengthRule(note.text.length, MAX_WORK_PAUSE_TEXT) };
    }
  }
  if (has(note, "updatedAt") && (typeof note.updatedAt !== "string" || (note.updatedAt !== "" && isNaN(Date.parse(note.updatedAt))))) {
    return { where: at(where, "updatedAt"), rule: "it must be empty or a date" };
  }
  if (has(note, "paused")) {
    if (typeof note.paused !== "boolean") {
      return { where: at(where, "paused"), rule: "it must be true or false" };
    }
    if (note.paused && (typeof note.text !== "string" || note.text.trim() === "")) {
      return { where: at(where, "paused"), rule: "it cannot be true while the text is empty" };
    }
  }
  return undefined;
}

const QUOTE = 34;
const BACKSLASH = 92;
const COLON = 58;
const OPEN_BRACE = 123;
const CLOSE_BRACE = 125;
const OPEN_BRACKET = 91;
const CLOSE_BRACKET = 93;

/** The offset of the quote that closes the string opened at `open`. */
function closingQuote(text: string, open: number): number {
  let from = open + 1;
  for (;;) {
    const quote = text.indexOf('"', from);
    let slash = quote - 1;
    while (text.charCodeAt(slash) === BACKSLASH) {
      slash--;
    }
    // An even number of backslashes before the quote (none included) leaves it unescaped.
    if ((quote - slash) % 2 === 1) {
      return quote;
    }
    from = quote + 1;
  }
}

/**
 * The offset of the first key written twice in the same object, or `undefined` when there is none.
 * `JSON.parse` accepts such a text and silently keeps the last value. A Git merge that keeps both
 * sides of two new notes can leave one object with the fields of both, so one note would be lost
 * with no sign. The parsed value no longer shows it, so this reads the text, which must already
 * have been accepted by `JSON.parse`.
 */
export function findRepeatedKey(text: string): number | undefined {
  // The keys of each open object; `undefined` for an open list.
  const open: (Set<string> | undefined)[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === OPEN_BRACE) {
      open.push(new Set());
    } else if (code === OPEN_BRACKET) {
      open.push(undefined);
    } else if (code === CLOSE_BRACE || code === CLOSE_BRACKET) {
      open.pop();
    } else if (code === QUOTE) {
      const end = closingQuote(text, i);
      let next = end + 1;
      while (text.charCodeAt(next) <= 32) {
        next++;
      }
      if (text.charCodeAt(next) === COLON) {
        const written = text.slice(i, end + 1);
        const key = written.includes("\\") ? (JSON.parse(written) as string) : written.slice(1, -1);
        const keys = open[open.length - 1];
        if (keys?.has(key)) {
          return i;
        }
        keys?.add(key);
      }
      i = end;
    }
  }
  return undefined;
}

/**
 * The first value of a parsed data file (or of the data about to be saved) that breaks an official
 * limit or format, or `undefined` when there is none. `raw` must already be a JSON object whose data
 * version this MindStream reads; the checks run in the order of the file: the top-level fields,
 * the types, the categories, the notes, then the Work Pause note.
 */
export function findDataFault(raw: Raw): DataFault | undefined {
  if (has(raw, "version") && !(Number.isSafeInteger(raw.version) && (raw.version as number) >= 1)) {
    return { where: `the top-level field "version"`, rule: "it must be a whole number of 1 or more" };
  }
  if (has(raw, "workspaceID") && !isWorkspaceIdFormat(raw.workspaceID)) {
    return { where: `the top-level field "workspaceID"`, rule: `it must be ${ID_LENGTH} characters from ${ID_RULE_ALPHABET}` };
  }
  return (
    listFault(raw, "types", (def, index, seen) => definitionFault(def, index, "type", seen)) ??
    listFault(raw, "categories", (def, index, seen) => definitionFault(def, index, "category", seen)) ??
    listFault(raw, "items", noteFault) ??
    (has(raw, "workPauseNote") ? workPauseFault(raw.workPauseNote) : undefined)
  );
}
