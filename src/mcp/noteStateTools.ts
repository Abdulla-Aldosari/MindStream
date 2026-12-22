/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MINDSTREAM_STATUSES } from "../models";
import { STATUS_RULE, defineTool } from "./toolKit";
import { agentWrite, changedList, noteReceipt } from "./writeReceipt";

const idProperty = { type: "string", description: "The note's id, from list_notes." };

export const setNoteStatus = defineTool({
  name: "set_note_status",
  title: "Set a note's status",
  description: ["Sets a note's status; canceled means the work was dropped.", STATUS_RULE].join(" "),
  properties: { id: idProperty, status: { type: "string", enum: [...MINDSTREAM_STATUSES] } },
  required: ["id", "status"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { previous, captured } = notes.changeStatus(args.id, args.status, agentWrite("set_note_status", folder, reply));
    return noteReceipt(captured, { changed: changedList(captured.status === previous ? [] : ["status"]), status: captured.status, previous });
  },
});

export const setTaskCompleted = defineTool({
  name: "set_task_completed",
  title: "Tick or untick a task",
  description: "Ticks or unticks one task of a note. It never changes the note's status.",
  properties: {
    id: idProperty,
    index: { type: "integer", minimum: 0, description: "The task's 0-based position." },
    title: { type: "string", description: "The task's current title, exactly as stored: it proves the list did not change." },
    completed: { type: "boolean" },
  },
  required: ["id", "index", "title", "completed"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { previous, captured } = notes.setTaskCompleted(args.id, args.index, args.title, args.completed, agentWrite("set_task_completed", folder, reply));
    return noteReceipt(captured, { changed: changedList(previous === args.completed ? [] : ["tasks"]), taskCounts: captured.taskCounts });
  },
});

export const setNoteArchived = defineTool({
  name: "set_note_archived",
  title: "Archive or unarchive a note",
  description: "Archives a note (read-only, and out of the default lists) or unarchives it. Do it only when the user asks. It never changes the status and never deletes anything.",
  properties: { id: idProperty, archived: { type: "boolean", description: "true to archive, false to unarchive." } },
  required: ["id", "archived"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: async (args, { notes, folder }, reply) => {
    // The values were taken before unarchiving awaited the link (file `09` Q1); nothing is read again here.
    const { previous, captured } = await notes.setArchived(args.id, args.archived, agentWrite("set_note_archived", folder, reply));
    return noteReceipt(captured, { changed: changedList(captured.archived === previous ? [] : ["archived"]), archived: captured.archived, previous });
  },
});
