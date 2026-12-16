/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MINDSTREAM_STATUSES } from "../models";
import { STATUS_RULE, WORKSPACE_RULE, WRITE_RULE, defineTool } from "./toolKit";
import { changedList, noteReceipt, receiptCheck } from "./writeReceipt";

const idProperty = { type: "string", description: "The note's id, from list_notes." };

export const setNoteStatus = defineTool({
  name: "set_note_status",
  title: "Set a note's status",
  description: [
    "Moves a note to a status: pending, in-progress, completed or canceled (canceled means the work was dropped).",
    "It applies at once and returns the previous status. Archived notes are read-only (NOTE_ARCHIVED).",
    STATUS_RULE,
    WRITE_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: { id: idProperty, status: { type: "string", enum: [...MINDSTREAM_STATUSES] } },
  required: ["id", "status"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { previous, captured } = notes.changeStatus(args.id, args.status, { checkReceipt: receiptCheck("set_note_status", folder, reply) });
    return noteReceipt(captured, { changed: changedList(captured.status === previous ? [] : ["status"]), status: captured.status, previous });
  },
});

export const setTaskCompleted = defineTool({
  name: "set_task_completed",
  title: "Tick or untick a task",
  description: [
    "Checks or unchecks one task of a note. index is the task's 0-based position and title its current title, exactly as stored (from get_note or get_note_tasks): if the list changed meanwhile you get CONFLICT: read the tasks again. It takes no expectedRev.",
    "It never changes the note's status. Archived notes are read-only (NOTE_ARCHIVED).",
    WRITE_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: idProperty,
    index: { type: "integer", minimum: 0, description: "The task's 0-based position." },
    title: { type: "string", description: "The task's current title, as a check that the list did not change." },
    completed: { type: "boolean" },
  },
  required: ["id", "index", "title", "completed"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { previous, captured } = notes.setTaskCompleted(args.id, args.index, args.title, args.completed, { checkReceipt: receiptCheck("set_task_completed", folder, reply) });
    return noteReceipt(captured, { changed: changedList(previous === args.completed ? [] : ["tasks"]), taskCounts: captured.taskCounts });
  },
});

export const setNoteArchived = defineTool({
  name: "set_note_archived",
  title: "Archive or unarchive a note",
  description: [
    "Archives a note (it becomes read-only and leaves the default lists) or unarchives it. It never changes the status and never deletes anything.",
    "Unarchiving also re-finds the note's code link. Do not archive a note without the user asking for it.",
    WRITE_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: { id: idProperty, archived: { type: "boolean", description: "true to archive, false to unarchive." } },
  required: ["id", "archived"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: async (args, { notes, folder }, reply) => {
    // The values were taken before unarchiving awaited the link (file `09` Q1); nothing is read again here.
    const { previous, captured } = await notes.setArchived(args.id, args.archived, { checkReceipt: receiptCheck("set_note_archived", folder, reply) });
    return noteReceipt(captured, { changed: changedList(captured.archived === previous ? [] : ["archived"]), archived: captured.archived, previous });
  },
});
