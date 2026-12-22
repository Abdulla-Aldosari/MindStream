/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { DescriptionPartResult } from "../notesService";
import { MAX_UPLOAD_PARTS, UPLOAD_PART_CHARS, UploadAction } from "../uploadStore";
import { ToolData, ToolDefinition } from "./mcpTypes";
import { SchemaProperties, defineTool } from "./toolKit";
import { agentWrite, changedList, noteReceipt } from "./writeReceipt";

/**
 * The four description tools (file `08` T1 to T6, U-8, X1; file `11` § 0.5),
 * registered in `MCP_TOOLS` together with the locks of file `13`. Every rule is
 * in `NotesService`; a handler checks the arguments, calls the service once
 * with the client's name (`agentWrite`) and awaits nothing before it (file `09`
 * Q1).
 */

/** The most characters of one part, as every text of these tools writes it. */
const PART_CHARS = UPLOAD_PART_CHARS.toLocaleString("en-US");

/** How a text is sent in parts (file `08` T2, U-8). Each of the three tools says it whole: an agent may have loaded only one of them. */
const PARTS_RULE = `For a text over ${PART_CHARS} characters, or whenever you prefer smaller pieces: send part 1 alone, then the other parts with the uploadId from its reply, in any order. Nothing is stored until a reply says saved: true.`;

const idProperty = { type: "string", description: "The note's id, from list_notes." };

/** The arguments of a multipart tool (file `11` § 0.5, F6). No range is set in the schema, so a wrong value gets INVALID_INPUT with its fix. */
const PART_PROPERTIES: SchemaProperties = {
  id: idProperty,
  part: { type: "integer", description: "1 for the first or only part, then 2 to parts." },
  parts: { type: "integer", description: `Required with part 1: how many parts in all, 1 to ${MAX_UPLOAD_PARTS}.` },
  text: { type: "string", description: `The text of this part, at most ${PART_CHARS} characters, stored exactly as sent.` },
  totalLength: { type: "integer", description: "Optional, with part 1: the UTF-16 length of the whole text, computed by a tool. Nothing is saved if it does not match." },
  uploadId: { type: "string", description: "With parts 2 and up: the uploadId from the reply to part 1. With part 1: restarts that upload." },
};

const EXPECTED_REV = { type: "integer", minimum: 1, description: "The note's rev from your last read or write of it." };

/** The reply of a part: the receipt of the save, or the state of the open upload (file `08` X1). */
function partReply(result: DescriptionPartResult): ToolData {
  if (result.saved) {
    return noteReceipt(result.captured, { saved: true, changed: changedList(result.changed ? ["description"] : []), descriptionLength: result.descriptionLength });
  }
  return {
    id: result.captured.id,
    title: result.captured.title,
    uploadId: result.uploadId,
    saved: false,
    parts: result.parts,
    missing: result.missing,
    receivedLength: result.receivedLength,
  };
}

function partTool(action: UploadAction, name: string, title: string, lead: string[], destructive: boolean): ToolDefinition {
  const properties: SchemaProperties =
    action === "replace"
      ? { ...PART_PROPERTIES, expectedRev: { ...EXPECTED_REV, description: "With part 1: the note's rev from your last read or write of it." } }
      : PART_PROPERTIES;
  return defineTool({
    name,
    title,
    description: lead.join(" "),
    properties,
    required: ["id", "part", "text"],
    kind: "write",
    destructive,
    replyBudget: "met",
    run: (args, { notes, folder }, reply) => partReply(notes.writeDescriptionPart(action, args, agentWrite(name, folder, reply))),
  });
}

export const newNoteDescription = partTool(
  "new",
  "new_note_description",
  "Write a note's first description",
  ["Writes the first description of a note that has none.", PARTS_RULE],
  false
);

export const replaceNoteDescription = partTool(
  "replace",
  "replace_note_description",
  "Replace a note's description",
  ["Replaces the whole description of a note; an empty text clears it.", PARTS_RULE],
  true
);

export const appendNoteDescription = partTool(
  "append",
  "append_note_description",
  "Add text at the end of a note's description",
  [
    "Adds text at the very end of a note's description, exactly as sent: begin it with the line breaks you need.",
    PARTS_RULE,
    "If you cannot tell whether a call was saved, read the note before you send it again: a second append adds the text twice.",
  ],
  false
);

export const editNoteDescription = defineTool({
  name: "edit_note_description",
  title: "Change passages of a note's description",
  description: [
    "Replaces exact passages of a note's description and leaves the rest as it is. Each find must occur exactly once in the current text; all edits apply or none.",
    `All find and replace text of one call together is at most ${PART_CHARS} characters.`,
  ].join(" "),
  properties: {
    id: idProperty,
    expectedRev: EXPECTED_REV,
    edits: {
      type: "array",
      description: "The changes, applied together to the description as it was before the call.",
      items: {
        type: "object",
        properties: {
          find: { type: "string", description: "The exact passage as stored: line endings, spaces and marks count." },
          replace: { type: "string", description: "The new text; empty deletes the passage." },
        },
        required: ["find", "replace"],
        additionalProperties: false,
      },
    },
  },
  required: ["id", "expectedRev", "edits"],
  kind: "write",
  destructive: true,
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const { changed, captured, descriptionLength } = notes.editDescription(args.id, args.expectedRev, args.edits, agentWrite("edit_note_description", folder, reply));
    return noteReceipt(captured, { changed: changedList(changed ? ["description"] : []), descriptionLength });
  },
});

/** The four tools, in the order of file `08` T1. */
export const DESCRIPTION_TOOLS: readonly ToolDefinition[] = [newNoteDescription, replaceNoteDescription, appendNoteDescription, editNoteDescription];
