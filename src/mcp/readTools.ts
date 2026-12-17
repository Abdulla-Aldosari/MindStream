/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MINDSTREAM_STATUSES } from "../models";
import { MAX_NOTE_DESCRIPTION } from "../noteInput";
import { PRIORITIES } from "../priority";
import { listPageMax } from "./listSnapshots";
import { MAX_UPLOAD_PARTS, UPLOAD_PART_CHARS } from "../uploadStore";
import { MAX_EXCERPT_CONTEXT } from "./notesQuery";
import { MCP_ERROR_CODES } from "./mcpTypes";
import { DATA_RULE, LIST_RULE, TABLE_PAGE_RULE, TASKS_RULE, WORKSPACE_RULE, WORK_PAUSE_NOTE_RULE, defineTool } from "./toolKit";

const stringList = (description: string) => ({ type: "array", items: { type: "string" }, description });

const projectSummary = defineTool({
  name: "project_summary",
  title: "Project summary",
  description: [
    "Counts of notes per status, priority and code-link state, how many are archived, whether priority is turned off, whether work is paused, whether saving is off, the version of the current agent rules (agentRulesVersion), and the limits in force for your client (limits).",
    "Every value in limits is a ceiling, never a promised count: limits.replyBytes is the most one tool reply may take for your client, limits.listPageMax is the highest limit list_notes takes from your client, limits.descriptionChars is the longest description a note may have, limits.uploadPartChars is the most text one part of a description tool may carry, and limits.uploadPartsMax the most parts of one upload.",
    "...Chars limits count UTF-16 code units (an emoji counts 2); replyBytes counts UTF-8 bytes.",
    "Call it before working with the notes to see their state. Use list_notes for the notes themselves.",
    `Every refusal code a MindStream tool can return: ${MCP_ERROR_CODES.join(", ")}.`,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {},
  kind: "read",
  replyBudget: "met",
  run: (_args, { query }, reply) => ({
    ...query.projectSummary(),
    limits: {
      replyBytes: reply.replyBytes,
      listPageMax: listPageMax(reply.replyBytes),
      descriptionChars: MAX_NOTE_DESCRIPTION,
      uploadPartChars: UPLOAD_PART_CHARS,
      uploadPartsMax: MAX_UPLOAD_PARTS,
    },
  }),
});

const tokenProperty = (tool: string) => ({ type: "string", description: `The token of the list's first page, to read its next pages. Send it exactly as ${tool} returned it.` });

const listNotes = defineTool({
  name: "list_notes",
  title: "List notes",
  description: [
    "Lists notes, most important first (priority, then the latest change), as entries with ids: id, title, rev, descriptionLength, status, typeId and categoryId, and when set priority, taskCounts, linkState (as stored) and archived. No dates, description or tasks.",
    "Every filter is optional and they combine; text matches the title, the description and the task titles. Archived notes are left out unless archived is include or only. A typeId or categoryId that does not exist is NOT_FOUND.",
    "The filter values typeId, categoryId and a single status are given once in fixed and left out of each entry; types and categories map the ids on the page to their labels.",
    "Each page holds as many whole entries as fit your reply budget, at most limit. When nextOffset is null the list is complete and token is null. Otherwise call again with only token, offset set to nextOffset, and optionally limit (no filter) until nextOffset is null; expiresIn is the most seconds the token stays valid.",
    LIST_RULE,
    "LIST_EXPIRED means the list ended: call list_notes again with your original filter and no token or offset.",
    DATA_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    status: stringList(`Only these statuses: ${MINDSTREAM_STATUSES.join(", ")}.`),
    typeId: { type: "string", description: "Only notes of this type id (see list_types_and_categories)." },
    categoryId: { type: "string", description: "Only notes in this category id (see list_types_and_categories)." },
    priority: stringList(`Only these priorities: ${PRIORITIES.join(", ")}, or none for notes without a priority.`),
    archived: { type: "string", enum: ["exclude", "include", "only"], description: "Default exclude." },
    hasLink: { type: "boolean", description: "true: only notes linked to code. false: only notes without a link." },
    linkState: stringList("Only notes whose code link is in one of these states: ok, changed (the code was not found any more), missing (the file is gone)."),
    text: { type: "string", description: "Words to look for, ignoring case." },
    limit: {
      type: "integer",
      minimum: 1,
      description: "Most entries per page, from 1 to limits.listPageMax of project_summary (it depends on your client). Default limits.listPageMax.",
    },
    token: tokenProperty("list_notes"),
    offset: { type: "integer", minimum: 0, description: "The position to start at: nextOffset of the previous page, sent with its token. Default 0." },
  },
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.listNotes(args, reply.replyBytes) }),
});

const expectedRevProperty = { type: "integer", description: "The note's rev as you read it with get_note or list_notes." };

const getNote = defineTool({
  name: "get_note",
  title: "Get a note",
  description: [
    "Returns one note. When the whole note fits your reply budget you get it in full: the description, the tasks with their 0-based indexes, the type and category ids with their labels, priority, status, updatedAt, and the code link as stored (file, lines) with its state.",
    "Otherwise you get a summary without the text: id, rev, title, status, priority, the type and category ids, descriptionLength, taskCounts and linkState; then read the description with get_note_description and the tasks with get_note_tasks.",
    "Its rev is the version you pass as expectedRev to get_note_description and get_note_tasks, and when you replace the description with update_note or the task list with set_note_tasks.",
    "The link is not re-found here: get_note_link re-finds it and shows the code; get_note_metadata gives the dates.",
    TASKS_RULE,
    DATA_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
  },
  required: ["id"],
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.getNote(args.id, reply.replyBytes) }),
});

const getNoteDescription = defineTool({
  name: "get_note_description",
  title: "Read a note's description",
  description: [
    "Returns one page of a note's description, cut to fit your reply budget: id, rev, page, pages, nextPage (null on the last page) and text.",
    "Start with page 1 and expectedRev, the note's rev from get_note or list_notes.",
    "To read in order, ask the returned nextPage, check that id, rev and page are the expected ones, append text once, and stop at nextPage: null. No character arithmetic is needed.",
    TABLE_PAGE_RULE,
    "CONFLICT means the note changed: discard what you read and start again from page 1 with the rev it gives. PAGES_NOT_READY means the pages are not prepared for this request: read the description again from page 1.",
    "It works while work is paused.",
    DATA_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
    expectedRev: expectedRevProperty,
    page: { type: "integer", minimum: 1, description: "The page to read: 1 first, then each nextPage. Default 1." },
  },
  required: ["id", "expectedRev"],
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.getNoteDescription(args.id, args.expectedRev, args.page, reply.replyBytes) }),
});

const getNoteTasks = defineTool({
  name: "get_note_tasks",
  title: "Read a note's tasks",
  description: [
    "Returns a note's tasks in order from offset, as many whole tasks as fit your reply budget, each with its 0-based index, title and completed; with total, returned, offset and nextOffset (null after the last task).",
    "Pass expectedRev, the note's rev from get_note or list_notes, then call again with offset set to nextOffset until it is null.",
    "CONFLICT means the note changed: discard what you read and start again from offset 0 with the rev it gives.",
    "It works while work is paused.",
    TASKS_RULE,
    DATA_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
    expectedRev: expectedRevProperty,
    offset: { type: "integer", minimum: 0, description: "The 0-based index of the first task to return: 0 first, then each nextOffset. Default 0." },
  },
  required: ["id", "expectedRev"],
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.getNoteTasks(args.id, args.expectedRev, args.offset, reply.replyBytes) }),
});

const getNoteMetadata = defineTool({
  name: "get_note_metadata",
  title: "Get a note's facts",
  description: [
    "Returns the facts of one note, never its text: rev, titleLength, status, priority, the type and category ids with their labels, archived, the dates (createdAt, updatedAt, completedAt, canceledAt, archivedAt), descriptionLength, taskCounts, and the code link as stored (file, lines) with its state.",
    "A fact that is not set is null. Lengths count UTF-16 code units (an emoji counts 2).",
    "The link is not re-found here: get_note_link re-finds it.",
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
  },
  required: ["id"],
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.getNoteMetadata(args.id, reply.replyBytes) }),
});

const getNoteLink = defineTool({
  name: "get_note_link",
  title: "Re-find a note's code link",
  description: [
    "Re-finds a note's code link and returns where the code is now (link: file and lines; linkState) with an excerpt of the current file: the linked lines and excerptLines lines of context on each side, as many as fit your reply budget.",
    "A line marked cut: true is shortened; linesLeftOut counts the lines left out.",
    "excerptError says why there is no excerpt: fileMissing, fileUnreadable, dataFile (the notes' own data file is never shown), or linesGone (the lines are past the end of the file). A note without a link returns only its id.",
    "It is the only read that re-finds a link; a moved link is stored without changing the note's rev.",
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
    excerptLines: { type: "integer", minimum: 0, maximum: MAX_EXCERPT_CONTEXT, description: "Lines of code context on each side of the linked lines. Default 3." },
  },
  required: ["id"],
  kind: "read",
  replyBudget: "met",
  run: async (args, { query }, reply) => ({ ...(await query.getNoteLink(args.id, args.excerptLines, reply.replyBytes)) }),
});

const listTypesAndCategories = defineTool({
  name: "list_types_and_categories",
  title: "List types and categories",
  description: [
    "Lists the note types and categories with their ids, labels and how many notes use each (noteCount, archived notes included): types with their icon when set, categories with isDefault on the built-in one and defaultTypeId when set.",
    "Use it to find the typeId or categoryId that add_note, update_note and list_notes take, and to check whether a category (a verification category, for example) exists before add_category.",
    "The types come first, then the categories, as whole rows that fit your reply budget. When nextOffset is null you have them all and token is null. Otherwise call again with only token and offset set to nextOffset until nextOffset is null; expiresIn is the most seconds the token stays valid.",
    "LIST_EXPIRED means the list ended: call list_types_and_categories again with no token or offset.",
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    token: tokenProperty("list_types_and_categories"),
    offset: { type: "integer", minimum: 0, description: "The position to start at: nextOffset of the previous page, sent with its token. Default 0." },
  },
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.listTypesAndCategories(args, reply.replyBytes) }),
});

const getWorkPauseNote = defineTool({
  name: "get_work_pause_note",
  title: "Get the Work Pause note",
  description: [
    "Returns one page of the Work Pause note, cut to fit your reply budget, with its updatedAt and whether work is paused (paused: every write is refused until the user resumes): page, pages, nextPage (null on the last page) and text.",
    "Read from page 1 to nextPage: null; if updatedAt or pages changes between pages, start again from page 1.",
    WORK_PAUSE_NOTE_RULE,
    "It stays readable while work is paused. An empty text means the user never wrote one.",
    DATA_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    page: { type: "integer", minimum: 1, description: "The page to read: 1 first, then each nextPage. Default 1." },
  },
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.getWorkPauseNote(args.page, reply.replyBytes) }),
});

/** The tools that only read: they work while work is paused and while saving is off. */
export const READ_TOOLS = [projectSummary, listNotes, getNote, getNoteDescription, getNoteTasks, getNoteMetadata, getNoteLink, listTypesAndCategories, getWorkPauseNote];
