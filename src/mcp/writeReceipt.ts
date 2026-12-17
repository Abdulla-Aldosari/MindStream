/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { writeReceiptTooLarge } from "../domainError";
import { ID_LENGTH } from "../ids";
import { MINDSTREAM_STATUSES } from "../models";
import { MAX_ICON, MAX_LABEL, MAX_NOTE_DESCRIPTION, MAX_NOTE_TITLE, MAX_TASKS } from "../noteInput";
import { CapturedNote, WriteOptions } from "../notesService";
import { MAX_UPLOAD_PARTS, UPLOAD_ID_LENGTH } from "../uploadStore";
import { ToolData } from "./mcpTypes";
import { ReplyContext, agentName, replyBytesOf } from "./replyBudget";
import { VIEW_FOCUS_REASONS, VIEW_NOT_SHOWN_MESSAGES } from "./viewPort";

/**
 * The small receipts of the write tools (file `07` W3, file `11` § 0.5) and
 * the check that a receipt can be delivered before anything changes (file
 * `02` B10, file `07` W10). A receipt never echoes content: no description,
 * no task title, no value before or after. Every field is bounded by
 * construction, so each tool has one largest receipt; only the `workspace`
 * text the router adds depends on the window. No SDK import and no `vscode`
 * import.
 */

/** The field names `changed` can list, in the order it lists them. */
export const RECEIPT_FIELDS = ["title", "typeId", "categoryId", "priority", "status", "archived", "tasks", "description"] as const;

export type ReceiptField = (typeof RECEIPT_FIELDS)[number];

/** The fields `update_note` can change until the description tools replace its description input. */
export const UPDATE_NOTE_FIELDS: readonly ReceiptField[] = ["title", "typeId", "categoryId", "priority", "description"];

/** The names of the fields a write actually wrote, in the order of `RECEIPT_FIELDS`; `[]` when it wrote nothing. */
export function changedList(written: Iterable<string>): ReceiptField[] {
  const names = new Set(written);
  return RECEIPT_FIELDS.filter((field) => names.has(field));
}

/** The fields every note receipt opens with: the note's `id`, its stored `title` and its `rev` after the write. */
export function noteReceipt(note: CapturedNote, extra: ToolData = {}): ToolData {
  return { id: note.id, title: note.title, rev: note.rev, ...extra };
}

/**
 * The character whose JSON costs the most bytes once a receipt is serialized
 * twice (the tool's JSON inside the MCP result's JSON): a control character,
 * 7 bytes per UTF-16 unit. A lone surrogate costs the same; any other
 * character costs less.
 */
const COSTLIEST_CHAR = "\u0001";

const LONGEST_ID = "z".repeat(ID_LENGTH);
const LONGEST_TITLE = COSTLIEST_CHAR.repeat(MAX_NOTE_TITLE);
const LONGEST_LABEL = COSTLIEST_CHAR.repeat(MAX_LABEL);
/** An icon name uses only letters, digits and dashes: one byte each. */
const LONGEST_ICON = "-".repeat(MAX_ICON);
const LONGEST_STATUS = MINDSTREAM_STATUSES.reduce((a, b) => (b.length > a.length ? b : a));
const LARGEST_NOTE = { id: LONGEST_ID, title: LONGEST_TITLE, rev: Number.MAX_SAFE_INTEGER };
const LARGEST_TASK_COUNTS = { done: MAX_TASKS, total: MAX_TASKS };
/** The receipt of a saved description (file `08` X1); `edit_note_description` sends it without `saved`. */
const LARGEST_DESCRIPTION_SAVE = { ...LARGEST_NOTE, changed: ["description"], descriptionLength: MAX_NOTE_DESCRIPTION };
/**
 * The reply of a part that is not the last (file `08` X1): no `rev`; `missing` is longest right after
 * part 1 of the most parts (part 1 is always held, so 2 to `MAX_UPLOAD_PARTS`). An `uploadId` uses
 * base64url characters: one byte each.
 */
const LARGEST_PART_REPLY = {
  id: LONGEST_ID,
  title: LONGEST_TITLE,
  uploadId: "-".repeat(UPLOAD_ID_LENGTH),
  saved: false,
  parts: MAX_UPLOAD_PARTS,
  missing: Array.from({ length: MAX_UPLOAD_PARTS - 1 }, (_, i) => i + 2),
  receivedLength: MAX_NOTE_DESCRIPTION,
};
/** Both replies of a multipart description tool: the receipt check of every part takes the larger (file `08` X1). */
const DESCRIPTION_UPLOAD_REPLIES = [{ ...LARGEST_DESCRIPTION_SAVE, saved: true }, LARGEST_PART_REPLY];

/**
 * The largest success data of each write tool, before the router adds
 * `workspace`. A tool with several shapes lists each one; its largest counts.
 * `focus_category` sends `message` only with `shown: false`, and never
 * `noteRevealed` (it takes no note).
 */
export const LARGEST_RECEIPTS: Readonly<Record<string, readonly ToolData[]>> = {
  add_note: [LARGEST_NOTE],
  update_note: [{ ...LARGEST_NOTE, changed: [...UPDATE_NOTE_FIELDS] }],
  set_note_status: [{ ...LARGEST_NOTE, changed: ["status"], status: LONGEST_STATUS, previous: LONGEST_STATUS }],
  set_note_archived: [{ ...LARGEST_NOTE, changed: ["archived"], archived: false, previous: false }],
  set_task_completed: [{ ...LARGEST_NOTE, changed: ["tasks"], taskCounts: LARGEST_TASK_COUNTS }],
  set_note_tasks: [{ ...LARGEST_NOTE, changed: ["tasks"], taskCounts: LARGEST_TASK_COUNTS }],
  new_note_description: DESCRIPTION_UPLOAD_REPLIES,
  replace_note_description: DESCRIPTION_UPLOAD_REPLIES,
  append_note_description: DESCRIPTION_UPLOAD_REPLIES,
  edit_note_description: [LARGEST_DESCRIPTION_SAVE],
  add_category: [{ id: LONGEST_ID, label: LONGEST_LABEL }],
  add_type: [{ id: LONGEST_ID, label: LONGEST_LABEL, icon: LONGEST_ICON }],
  focus_category: [{ shown: true }, ...VIEW_FOCUS_REASONS.map((reason) => ({ shown: false, reason, message: VIEW_NOT_SHOWN_MESSAGES[reason] }))],
};

/**
 * The bytes of the largest success receipt a write tool can send from this
 * window: its largest data plus the registered folder text the router adds,
 * measured with the one measure of every reply (`replyBytesOf`).
 */
export function largestReceiptBytes(toolName: string, folder: string): number {
  const shapes = LARGEST_RECEIPTS[toolName];
  if (!shapes) {
    throw new Error(`The write tool ${toolName} has no largest receipt.`);
  }
  return Math.max(...shapes.map((data) => replyBytesOf({ ok: true, data: { ...data, workspace: folder } })));
}

/**
 * The receipt check of one call (file `02` B10): refuses with
 * `WRITE_RECEIPT_TOO_LARGE` when the tool's largest receipt from this window
 * does not fit the request's budget. The write runs it after its other
 * refusals and before any change.
 */
export function receiptCheck(toolName: string, folder: string, reply: ReplyContext): () => void {
  return () => {
    if (largestReceiptBytes(toolName, folder) > reply.replyBytes) {
      throw writeReceiptTooLarge();
    }
  };
}

/**
 * The options of a write to an existing note by an agent (file `13` K9): the receipt check, and the
 * client's name, so the write meets `NOTE_BEING_EDITED` (K4) and an upload shows who opened it (K7).
 */
export function agentWrite(toolName: string, folder: string, reply: ReplyContext): WriteOptions {
  return { checkReceipt: receiptCheck(toolName, folder, reply), agent: agentName(reply.profile) };
}
