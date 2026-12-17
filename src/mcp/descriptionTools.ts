/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { DescriptionPartResult } from "../notesService";
import { UploadAction } from "../uploadStore";
import { ToolData, ToolDefinition } from "./mcpTypes";
import { SchemaProperties, WORKSPACE_RULE, WRITE_RULE, defineTool } from "./toolKit";
import { agentWrite, changedList, noteReceipt } from "./writeReceipt";

/**
 * The four description tools (file `08` T1 to T6, U-8, X1; file `11` § 0.5),
 * registered in `MCP_TOOLS` together with the locks of file `13`. Every rule is
 * in `NotesService`; a handler checks the arguments, calls the service once
 * with the client's name (`agentWrite`) and awaits nothing before it (file `09`
 * Q1).
 */

/** File `08` U-4: the part limit is a ceiling, not a size to aim for. */
const PART_SIZE_RULE = "Parts may be smaller than this and of different lengths; split wherever your client or model needs to.";

/** File `09` Q3: a single call has no protection against a repeat. */
const UNKNOWN_OUTCOME_RULE =
  "After an unknown outcome (WORKSPACE_NOT_RESPONDING, or the connection dropped), never send the text again blindly: read the note, compare descriptionLength with the length of the whole text you expect, and tell the user if you cannot establish what was saved.";

const idProperty = { type: "string", description: "The note's id, from list_notes." };

/** The arguments of a multipart tool (file `11` § 0.5, F6). No range is set in the schema, so a wrong value gets INVALID_INPUT with its fix. */
const PART_PROPERTIES: SchemaProperties = {
  id: idProperty,
  part: { type: "integer", description: "1 for the first part or a text sent in one call; then 2 to parts." },
  parts: { type: "integer", description: "Part 1 only: how many parts the whole text has, 1 to limits.uploadPartsMax. 1 saves at once." },
  text: { type: "string", description: "The text of this part, at most limits.uploadPartChars characters, stored exactly as sent." },
  totalLength: { type: "integer", description: "Part 1 only, optional: the UTF-16 length of the whole text, computed by a tool. A different joined length saves nothing." },
  uploadId: { type: "string", description: "Parts 2 to N: the uploadId from the reply to part 1. Part 1 sent again with it restarts the upload." },
};

const EXPECTED_REV = { type: "integer", minimum: 1, description: "The note's rev as you read it: from get_note or from the receipt of your last write to the note." };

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
    action === "replace" ? { ...PART_PROPERTIES, expectedRev: { ...EXPECTED_REV, description: `Part 1: ${EXPECTED_REV.description}` } } : PART_PROPERTIES;
  return defineTool({
    name,
    title,
    description: [...lead, PART_SIZE_RULE, WRITE_RULE, WORKSPACE_RULE].join(" "),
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
  [
    "Writes the first description of a note that has none (right after add_note). Refused with DESCRIPTION_EXISTS if the note already has one.",
    "Text longer than limits.uploadPartChars: send part 1 alone with parts, then the other parts with the uploadId from its reply, in any order.",
    "Nothing is saved until saved: true. Text is stored exactly as sent.",
    UNKNOWN_OUTCOME_RULE,
  ],
  false
);

export const replaceNoteDescription = partTool(
  "replace",
  "replace_note_description",
  "Replace a note's description",
  [
    "Replaces the whole description. Send expectedRev, the rev of your last read or receipt.",
    "Longer text: parts, as in new_note_description. A text sent in one call with empty text clears the description.",
    UNKNOWN_OUTCOME_RULE,
  ],
  true
);

export const appendNoteDescription = partTool(
  "append",
  "append_note_description",
  "Add text at the end of a note's description",
  [
    "Adds text at the very end, exactly as sent: no space or blank line is added, send them yourself.",
    "Longer text: parts, all or nothing.",
    "After an unknown outcome, read the note and compare descriptionLength with the whole expected length; never retry blindly.",
  ],
  false
);

export const editNoteDescription = defineTool({
  name: "edit_note_description",
  title: "Change passages of a note's description",
  description: [
    "Changes exact passages without resending the description. Each find must occur exactly once in the current text; all edits apply or none.",
    "NO_MATCH: read again. AMBIGUOUS_MATCH: use a longer passage.",
    "All find and replace text of one call together is at most limits.uploadPartChars characters; a larger change is several calls or replace_note_description.",
    WRITE_RULE,
    WORKSPACE_RULE,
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
