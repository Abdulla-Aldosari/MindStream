/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MINDSTREAM_STATUSES } from "../models";
import { PRIORITIES } from "../priority";
import { CodeLocation, captureNote } from "../notesService";
import { MAX_TASKS, invalid } from "../noteInput";
import { MAX_TASK_TITLE } from "../tasks";
import { TASKS_RULE, WORKSPACE_RULE, WRITE_RULE, defineTool } from "./toolKit";
import { focusQuietly } from "./viewPort";
import { changedList, noteReceipt, receiptCheck } from "./writeReceipt";

const idProperty = { type: "string", description: "The note's id, from list_notes." };

export const addNote = defineTool({
  name: "add_note",
  title: "Add a note",
  description: [
    "Creates a note with its title and small fields. Use it for out-of-scope findings you must not fix now and for 'verify by hand' items.",
    "To give the note tasks, call set_note_tasks afterwards with the id and the rev of this reply.",
    "If the result of add_note is unknown (WORKSPACE_NOT_RESPONDING, or the connection dropped), never call it again blindly: look for the note with list_notes by title and category, inspect the candidates with get_note, and tell the user if you are not sure.",
    "codeLocation links the note to code: filePath is relative to the project root with / separators, and the lines must exist; the extension builds the link from the file's real content.",
    "Pick typeId from list_types_and_categories when a type's label fits the note (a problem found, a plan, an open question); omit it to use the category's default type, and omit categoryId to use General. Omit priority to use the default; while priority is turned off a priority is refused.",
    "Do not use it to change an existing note: use update_note.",
    "revealInSidebar: true is an optional, separate request to show the note to the user in the sidebar. It returns nothing and never delays or changes this result: do not wait for it, check it, or retry it. It never opens the sidebar and never interrupts the user, and it does nothing when the sidebar is closed, work is paused, or the user has a form, dialog, or menu open.",
    TASKS_RULE,
    WRITE_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    title: { type: "string", description: "One line, at most 300 characters." },
    revealInSidebar: {
      type: "boolean",
      description: "Default false. Separately asks the sidebar to show the note's category and scroll the note into view. Returns nothing; do not wait for it.",
    },
    description: { type: "string", description: "Details, at most 50000 characters." },
    typeId: { type: "string", description: "A type id from list_types_and_categories." },
    categoryId: { type: "string", description: "A category id from list_types_and_categories." },
    priority: { type: "string", enum: [...PRIORITIES] },
    status: { type: "string", enum: [...MINDSTREAM_STATUSES], description: "Default pending. Set another status only when the user asks for it." },
    codeLocation: {
      type: "object",
      description: "The code the note is about.",
      properties: {
        filePath: { type: "string", description: "Relative to the project root, with / separators." },
        lineStart: { type: "integer", minimum: 1 },
        lineEnd: { type: "integer", minimum: 1, description: "Omit for a single line." },
      },
      required: ["filePath", "lineStart"],
      additionalProperties: false,
    },
  },
  required: ["title"],
  kind: "write",
  replyBudget: "met",
  run: async (args, { notes, view, folder }, reply) => {
    const { codeLocation, title, revealInSidebar, ...rest } = args;
    if (revealInSidebar !== undefined && typeof revealInSidebar !== "boolean") {
      throw invalid("revealInSidebar is not true or false", "Send true to show the note in the sidebar, or leave it out.");
    }
    const input = { title, ...rest };
    // The service checks every field of the location: a malformed one is refused as LINK_INVALID. The
    // link is awaited before the write's gate (file `11` F12); nothing is awaited after it.
    const link = codeLocation === undefined ? undefined : await notes.linkFor(codeLocation as CodeLocation);
    const note = notes.addNote(input, link, { checkReceipt: receiptCheck("add_note", folder, reply) });
    const receipt = noteReceipt(captureNote(note));
    if (revealInSidebar === true) {
      // A separate, secondary action: fired without waiting, its outcome is dropped, and it never changes
      // the receipt, which was taken above. The request is posted synchronously, after the state message
      // that carries the new note.
      void focusQuietly(view, { categoryId: note.categoryId, noteId: note.id });
    }
    return receipt;
  },
});

export const updateNote = defineTool({
  name: "update_note",
  title: "Update a note",
  description: [
    "Changes a note's fields. To add findings, use appendDescription: it adds a paragraph and never overwrites.",
    "To replace the description, pass expectedRev: the rev from get_note or from the receipt of your last write to the note; if the note changed meanwhile you get CONFLICT with its current rev: read it again with get_note and redo your change on what you read.",
    "Title, type, category and priority change at once. Code links cannot be edited. Archived notes are read-only (NOTE_ARCHIVED).",
    "Use set_note_status to change the status, set_note_tasks to replace the task list, and set_task_completed to tick one task.",
    TASKS_RULE,
    WRITE_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: idProperty,
    title: { type: "string" },
    typeId: { type: "string" },
    categoryId: { type: "string" },
    priority: { type: "string", enum: [...PRIORITIES] },
    appendDescription: { type: "string", description: "Text added as a new paragraph after the description." },
    description: { type: "string", description: "Replaces the whole description. Needs expectedRev." },
    expectedRev: { type: "integer", minimum: 1, description: "The note's rev as you read it." },
  },
  required: ["id"],
  kind: "write",
  destructive: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { id, expectedRev, ...patch } = args;
    const { changes, captured } = notes.updateNote(id, patch, { expectedRev }, { checkReceipt: receiptCheck("update_note", folder, reply) });
    return noteReceipt(captured, { changed: changedList(changes.map((change) => change.field)) });
  },
});

export const setNoteTasks = defineTool({
  name: "set_note_tasks",
  title: "Replace a note's task list",
  description: [
    "Replaces the whole task list of a note with the list you send, in order, or changes nothing: [] empties it.",
    `At most ${MAX_TASKS} tasks; each title is one line of 1 to ${MAX_TASK_TITLE} characters (line breaks become spaces and outer spaces are removed). A malformed task refuses the whole list with INVALID_INPUT; no task is dropped.`,
    "expectedRev is the note's rev from get_note or from the receipt of your last write to the note; if the note changed meanwhile you get CONFLICT with its current rev: read it again with get_note and redo your change on what you read.",
    "Use set_task_completed to tick one task. Archived notes are read-only (NOTE_ARCHIVED).",
    WRITE_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: idProperty,
    expectedRev: { type: "integer", minimum: 1, description: "The note's rev as you read it." },
    tasks: {
      type: "array",
      description: "The whole new task list, in order.",
      items: {
        type: "object",
        properties: { title: { type: "string" }, completed: { type: "boolean" } },
        required: ["title", "completed"],
        additionalProperties: false,
      },
    },
  },
  required: ["id", "expectedRev", "tasks"],
  kind: "write",
  destructive: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { changed, captured } = notes.setTasks(args.id, args.tasks, args.expectedRev, { checkReceipt: receiptCheck("set_note_tasks", folder, reply) });
    return noteReceipt(captured, { changed: changedList(changed ? ["tasks"] : []), taskCounts: captured.taskCounts });
  },
});
