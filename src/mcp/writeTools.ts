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
import { defineTool } from "./toolKit";
import { focusQuietly } from "./viewPort";
import { agentWrite, changedList, noteReceipt, receiptCheck } from "./writeReceipt";

const idProperty = { type: "string", description: "The note's id, from list_notes." };

export const addNote = defineTool({
  name: "add_note",
  title: "Add a note",
  description: [
    "Creates a note with its title and small fields.",
    "For a finding outside the task or a 'verify by hand' item, suggest the note and add it only after the user agrees; if the user asked for it, add it at once.",
    "Then write its text with new_note_description and its checklist with set_note_tasks.",
    "Pick a typeId when a type's label fits the note (a problem found, a plan, an open question).",
    "If you cannot tell whether the note was created (WORKSPACE_NOT_RESPONDING, or the connection dropped), never call it again blindly: look for the note with list_notes, and tell the user if you are not sure.",
  ].join(" "),
  properties: {
    title: { type: "string", description: "One line, at most 300 characters." },
    revealInSidebar: {
      type: "boolean",
      description: "Default false. true also shows the note in the sidebar if it is open. It returns nothing: do not wait for it, check it, or retry it.",
    },
    typeId: { type: "string", description: "A type id from list_types_and_categories. Default: the category's default type." },
    categoryId: { type: "string", description: "A category id from list_types_and_categories. Default: General." },
    priority: { type: "string", enum: [...PRIORITIES] },
    status: { type: "string", enum: [...MINDSTREAM_STATUSES], description: "Default pending. Set another status only when the user asks for it." },
    codeLocation: {
      type: "object",
      description: "The code the note is about; the lines must exist.",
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
  description:
    "Changes a note's title, type, category or priority; what you leave out stays as it is. Code links cannot be edited. Status, tasks and description have their own tools.",
  properties: {
    id: idProperty,
    title: { type: "string" },
    typeId: { type: "string" },
    categoryId: { type: "string" },
    priority: { type: "string", enum: [...PRIORITIES] },
  },
  required: ["id"],
  kind: "write",
  destructive: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { id, ...patch } = args;
    const { changes, captured } = notes.updateNote(id, patch, {}, agentWrite("update_note", folder, reply));
    return noteReceipt(captured, { changed: changedList(changes.map((change) => change.field)) });
  },
});

export const setNoteTasks = defineTool({
  name: "set_note_tasks",
  title: "Replace a note's task list",
  description: [
    "Replaces a note's whole task list with the list you send, in order; [] empties it.",
    `At most ${MAX_TASKS} tasks, each title one line of at most ${MAX_TASK_TITLE} characters. One malformed task refuses the whole list.`,
    "To tick one task, use set_task_completed.",
  ].join(" "),
  properties: {
    id: idProperty,
    expectedRev: { type: "integer", minimum: 1, description: "The note's rev from your last read or write of it." },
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
    const { changed, captured } = notes.setTasks(args.id, args.tasks, args.expectedRev, agentWrite("set_note_tasks", folder, reply));
    return noteReceipt(captured, { changed: changedList(changed ? ["tasks"] : []), taskCounts: captured.taskCounts });
  },
});
