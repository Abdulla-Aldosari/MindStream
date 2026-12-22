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
import { DATA_RULE, LIST_RULE, SchemaProperties, TABLE_PAGE_RULE, TASKS_RULE, WORK_PAUSE_NOTE_RULE, defineTool } from "./toolKit";

const stringList = (description: string) => ({ type: "array", items: { type: "string" }, description });

const projectSummary = defineTool({
  name: "project_summary",
  title: "Project summary",
  description: [
    "Returns the state of the notes: counts per status, priority and code-link state, the archived count, whether priority is off, work is paused or saving is off, the current agentRulesVersion, and the limits for your client.",
    "Call it before working with the notes.",
    "Each limit is a ceiling, not a promised count. The ...Chars limits count UTF-16 units (an emoji counts 2); replyBytes counts UTF-8 bytes.",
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

/** How both list tools are read on; what an ended list needs is in the `fix` of `LIST_EXPIRED`. */
const NEXT_PAGE_RULE = "For the next page, send only token and offset (the returned nextOffset) until nextOffset is null; expiresIn is the most seconds the token stays valid.";

const PAGE_PROPERTIES: SchemaProperties = {
  token: { type: "string", description: "The token returned with page 1, sent exactly as it was returned." },
  offset: { type: "integer", minimum: 0, description: "The nextOffset of the previous page, sent with its token." },
};

const listNotes = defineTool({
  name: "list_notes",
  title: "List notes",
  description: [
    "Lists notes as short entries, most important first (priority, then the latest change): id, title, rev, descriptionLength, status, typeId, categoryId and, when set, priority, taskCounts, linkState and archived.",
    "Filters are optional and combine. A typeId, categoryId or single status you filter by is given once in fixed, not in each entry; types and categories map ids to labels.",
    NEXT_PAGE_RULE,
    LIST_RULE,
    DATA_RULE,
  ].join(" "),
  properties: {
    status: stringList(`Any of: ${MINDSTREAM_STATUSES.join(", ")}.`),
    typeId: { type: "string", description: "A type id from list_types_and_categories." },
    categoryId: { type: "string", description: "A category id from list_types_and_categories." },
    priority: stringList(`Any of: ${PRIORITIES.join(", ")}, none (no priority set).`),
    archived: { type: "string", enum: ["exclude", "include", "only"], description: "Default exclude." },
    hasLink: { type: "boolean", description: "true: only notes linked to code. false: only the others." },
    linkState: stringList("Any of: ok, changed (the code was not found any more), missing (the file is gone or cannot be read)."),
    text: { type: "string", description: "One word or exact phrase to find in the title, the description or a task title, ignoring case." },
    limit: {
      type: "integer",
      minimum: 1,
      description: "Most entries per page. Leave it out to get as many as fit.",
    },
    ...PAGE_PROPERTIES,
  },
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.listNotes(args, reply.replyBytes) }),
});

const expectedRevProperty = { type: "integer", description: "The note's rev from get_note or list_notes." };

const getNote = defineTool({
  name: "get_note",
  title: "Get a note",
  description: [
    "Returns one note. If it fits your reply budget you get all of it: description, tasks with 0-based indexes, type and category with labels, priority, status, updatedAt, rev and the stored code link.",
    "Otherwise you get a summary with descriptionLength and taskCounts: read the text with get_note_description and the tasks with get_note_tasks.",
    "Pass its rev as expectedRev where a tool asks for it.",
    TASKS_RULE,
    DATA_RULE,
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
    "Returns one page of a note's description: text, page, pages, rev and nextPage (null on the last page).",
    "Start at page 1, ask for each nextPage, and join the texts in order with nothing between them.",
    TABLE_PAGE_RULE,
    "Works while work is paused.",
    DATA_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
    expectedRev: expectedRevProperty,
    page: { type: "integer", minimum: 1, description: "1 first, then each nextPage. Default 1." },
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
    "Returns a note's tasks in order, each with its 0-based index, title and completed, as many as fit your reply budget, with total and nextOffset.",
    "Call again with offset set to nextOffset until it is null. Works while work is paused.",
    TASKS_RULE,
    DATA_RULE,
  ].join(" "),
  properties: {
    id: { type: "string", description: "The note's id, from list_notes." },
    expectedRev: expectedRevProperty,
    offset: { type: "integer", minimum: 0, description: "0 first, then each nextOffset. Default 0." },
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
    "Returns the facts of one note, never its text: rev, status, priority, type and category with labels, archived, the dates (created, updated, completed, canceled, archived), titleLength, descriptionLength, taskCounts and the stored code link.",
    "A fact that is not set is null. Lengths count UTF-16 units (an emoji counts 2).",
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
    "Finds where a note's linked code is now, and returns its file, lines and linkState with an excerpt: the linked lines and excerptLines lines of context on each side, as many as fit your reply budget.",
    "cut: true marks a shortened line; linesLeftOut counts the lines left out.",
    "excerptError says why there is no excerpt: fileMissing, fileUnreadable, dataFile (never shown) or linesGone (past the end of the file).",
    "A note without a link returns only its id. A moved link is stored without changing rev.",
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
    "Lists the note types and categories with id, label and noteCount (archived notes included); types with their icon, categories with isDefault and defaultTypeId.",
    "Use it to find a typeId or categoryId, and to check whether one exists before you create it.",
    NEXT_PAGE_RULE,
  ].join(" "),
  properties: PAGE_PROPERTIES,
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.listTypesAndCategories(args, reply.replyBytes) }),
});

const getWorkPauseNote = defineTool({
  name: "get_work_pause_note",
  title: "Get the Work Pause note",
  description: [
    "Returns one page of the Work Pause note: text, page, pages, nextPage (null on the last page), updatedAt and paused (true: every write is refused until the user resumes).",
    WORK_PAUSE_NOTE_RULE,
    "If updatedAt or pages changes between pages, start again from page 1. An empty text means the user never wrote one.",
    DATA_RULE,
  ].join(" "),
  properties: {
    page: { type: "integer", minimum: 1, description: "1 first, then each nextPage. Default 1." },
  },
  kind: "read",
  replyBudget: "met",
  run: (args, { query }, reply) => ({ ...query.getWorkPauseNote(args.page, reply.replyBytes) }),
});

/** The tools that only read: they work while work is paused and while saving is off. */
export const READ_TOOLS = [projectSummary, listNotes, getNote, getNoteDescription, getNoteTasks, getNoteMetadata, getNoteLink, listTypesAndCategories, getWorkPauseNote];
