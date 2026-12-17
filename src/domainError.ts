/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Refusals raised by `NotesService`. The storage (`StorageError`) and archived
 * notes (`ArchivedNoteError`) carry their own codes; together they form the
 * stable list in `ERROR_CODES`, the same for the sidebar and automated callers.
 * Every message is complete and safe to show as is: the reason, that nothing
 * was changed, and how to resolve it. The reason and the fix are also kept as
 * two values, so an automated caller gets them apart without parsing.
 */

import { ID_ALPHABET, ID_LENGTH, foldIdCase, idFault } from "./ids";

export type DomainErrorCode =
  | "WORK_PAUSED"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "DUPLICATE"
  | "LINK_INVALID"
  | "WRITE_RECEIPT_TOO_LARGE"
  | "DESCRIPTION_EXISTS"
  | "NO_MATCH"
  | "AMBIGUOUS_MATCH"
  | "NOTE_BUSY"
  | "NOTE_BEING_EDITED"
  | "UPLOAD_UNKNOWN"
  | "UPLOAD_CANCELED";

/**
 * Every code a refused MindStream write can carry, and `LIST_EXPIRED` of the list reads (file `06` X4),
 * with the description and lock codes of file `08` X2 and file `13` K10.
 */
export const ERROR_CODES = [
  "WORK_PAUSED",
  "STORAGE_BLOCKED",
  "WRITE_FAILED",
  "NOT_FOUND",
  "INVALID_INPUT",
  "CONFLICT",
  "DUPLICATE",
  "LINK_INVALID",
  "NOTE_ARCHIVED",
  "WRITE_RECEIPT_TOO_LARGE",
  "LIST_EXPIRED",
  "DESCRIPTION_EXISTS",
  "NO_MATCH",
  "AMBIGUOUS_MATCH",
  "NOTE_BUSY",
  "NOTE_BEING_EDITED",
  "UPLOAD_UNKNOWN",
  "UPLOAD_CANCELED",
] as const;

export type MindStreamErrorCode = (typeof ERROR_CODES)[number];

/** Bounded values a refusal hands to an automated caller beside its message: never a whole note or text the caller sent. */
export type RefusalFields = Record<string, string | number | boolean>;

export interface DomainErrorOptions {
  /** `CONFLICT`: the note's `id`. `DUPLICATE`: the existing entry's `id` and `label`. */
  fields?: RefusalFields;
  /** The whole message, for the rare refusal that is not worded "Not saved: ...". */
  message?: string;
}

export class DomainError extends Error {
  /** Extra values of the code, for an automated caller. */
  readonly fields?: RefusalFields;

  constructor(
    readonly code: DomainErrorCode,
    /** Why it was refused: lower case, no final period. */
    readonly reason: string,
    /** One next step, as a sentence. */
    readonly fix: string,
    options: DomainErrorOptions = {}
  ) {
    super(options.message ?? refusal(reason, fix));
    this.name = "DomainError";
    this.fields = options.fields;
  }
}

/** Longest part of a caller's value a refusal repeats, in UTF-16 code units. */
export const MAX_ECHO = 40;

/**
 * A caller's value as a refusal repeats it: quoted and escaped as JSON, and cut
 * after `MAX_ECHO` units (never inside a surrogate pair) with the cut marked by
 * "…", so a refusal never grows with what the caller sent.
 */
export function quoted(value: unknown): string {
  const text = String(value);
  if (text.length <= MAX_ECHO) {
    return JSON.stringify(text);
  }
  const lead = text.charCodeAt(MAX_ECHO - 1);
  const end = lead >= 0xd800 && lead <= 0xdbff ? MAX_ECHO - 1 : MAX_ECHO;
  return JSON.stringify(`${text.slice(0, end)}…`);
}

/** The MindStream code of a refusal, or `undefined` for any other error. */
export function errorCodeOf(err: unknown): MindStreamErrorCode | undefined {
  const code = err instanceof Error ? (err as { code?: unknown }).code : undefined;
  return typeof code === "string" && (ERROR_CODES as readonly string[]).includes(code) ? (code as MindStreamErrorCode) : undefined;
}

/** Builds a refusal message: `Not saved: <reason>. Nothing was changed. <fix>` (`reason` has no final period). */
export function refusal(reason: string, fix: string): string {
  return `Not saved: ${reason}. Nothing was changed. ${fix}`;
}

/** The kinds of entry a caller names by id. */
export type IdKind = "note" | "type" | "category";

/** Where a caller finds the ids of a kind. */
const ID_SOURCE: Record<IdKind, string> = { note: "list_notes", type: "list_types_and_categories", category: "list_types_and_categories" };

function invalidId(kind: IdKind, reason: string): DomainError {
  return new DomainError("INVALID_INPUT", reason, `Copy the ID exactly from ${ID_SOURCE[kind]} or from the reply that gave it; do not retype or change it.`);
}

/**
 * The id a caller sent, with ASCII upper case folded to lower case (file `04` I3), refused with
 * `INVALID_INPUT` when it cannot be an id of this kind, one fault at a time in the order of I6: a
 * character outside the alphabet, a length other than 8, a failed check character. The echo is the
 * value as sent, cut by `quoted`. A refusal never says that an entry was deleted or mistyped.
 */
export function checkedId(kind: IdKind, value: unknown): string {
  if (typeof value !== "string") {
    throw invalidId(kind, `the ${kind} ID must be text`);
  }
  const id = foldIdCase(value);
  const shown = `${quoted(value)} is not a valid ${kind} ID`;
  switch (idFault(id)) {
    case "alphabet": {
      // Folding keeps every position, so the character is shown as it was sent.
      const sent = [...value];
      const bad = [...id].findIndex((ch) => !ID_ALPHABET.includes(ch));
      return fail(invalidId(kind, `${shown}: it contains ${JSON.stringify(sent[bad])}; IDs use only 0–9 and the letters a–z except i, l, o and u`));
    }
    case "length":
      return fail(invalidId(kind, `${shown}: IDs are ${ID_LENGTH} characters, and this has ${id.length}`));
    case "check":
      return fail(invalidId(kind, `${shown}: its last character does not match the first seven, so no entry can have this ID`));
    default:
      return id;
  }
}

function fail(err: DomainError): never {
  throw err;
}

/**
 * The refusal for a well-formed id that matches nothing of its kind. The sidebar and an agent read
 * the same reason and step; no other text is kept for it. It never says that the entry was deleted.
 */
export function idNotFound(kind: IdKind, value: unknown): DomainError {
  return new DomainError("NOT_FOUND", `no ${kind} has the ID ${quoted(value)}`, "Check the ID again and make sure it's the one you mean.");
}

/** The refusal for a note id that matches no note. Shared by the service's lookup and the read layer. */
export function noteNotFound(id: unknown): DomainError {
  return idNotFound("note", id);
}

/**
 * The refusal of a write whose largest possible receipt cannot fit the reply budget of the client
 * (file `07` W10, file `02` B10): raised before anything changes. A fixed text; no path is echoed.
 * Only an automated caller meets it: the sidebar sets no budget.
 */
export function writeReceiptTooLarge(): DomainError {
  return new DomainError("WRITE_RECEIPT_TOO_LARGE", "this write cannot be confirmed within the reply budget of this client", "Tell the user.");
}

/**
 * Another multi-part write of the note's description is open (file `08` U-9, file `13` K1). An agent
 * reads the reason and fix of file `13` K10 and the note's `id` only, never the `uploadId`, the title or
 * the client. The user, whose sidebar shows the whole message, reads which note is locked and how to
 * free it (file `13` § 3).
 */
export function noteBusy(noteId: string, title: string): DomainError {
  return new DomainError(
    "NOTE_BUSY",
    "another write of this note's description is open",
    "Continue your open upload with its uploadId; restart with part 1 only to replace it. Otherwise wait.",
    {
      fields: { id: noteId },
      message: refusal(`an AI agent is writing the description of "${title}"`, "Wait for it to finish, or cancel it from the bar at the bottom of the sidebar."),
    }
  );
}

/** An agent's write of a note whose form is open in the sidebar with unsaved changes (file `13` K4, K10). */
export function noteBeingEdited(noteId: string): DomainError {
  return new DomainError(
    "NOTE_BEING_EDITED",
    "the user is editing this note in MindStream and has not saved it",
    "Tell the user you are waiting for them to save or cancel the edit, then send the same call again. Do not write another note instead.",
    { fields: { id: noteId } }
  );
}

/** A part of an upload the user canceled from the sidebar's bar, within the cancel record's 10 minutes (file `13` K3, K10, K11). */
export function uploadCanceled(noteId: string): DomainError {
  return new DomainError("UPLOAD_CANCELED", "the user canceled this write", "Do not send more parts and do not start again unless the user asks.", {
    fields: { id: noteId },
  });
}

/** No open upload of the note has this `uploadId`: it was saved, expired, dropped, or lost at a reload (file `08` U-8, file `13` K10). */
export function uploadUnknown(noteId: string): DomainError {
  return new DomainError("UPLOAD_UNKNOWN", "no open write matches this uploadId", "Read the note before restarting; if you cannot establish what was saved, tell the user.", {
    fields: { id: noteId },
  });
}

/** `new_note_description` on a note whose stored description is not empty (file `08` T1). */
export function descriptionExists(noteId: string, rev: number): DomainError {
  return new DomainError("DESCRIPTION_EXISTS", "the note already has a description", "Use replace_note_description or edit_note_description.", {
    fields: { id: noteId, rev },
  });
}

/** The `find` of edit number `edit` (1-based) does not occur in the stored description (file `08` T3). Nothing the caller sent is repeated. */
export function noMatch(edit: number): DomainError {
  return new DomainError("NO_MATCH", `the passage of edit ${edit} does not occur in the description`, "Read the description again and copy the passage exactly.", {
    fields: { edit },
  });
}

/** The `find` of edit number `edit` (1-based) occurs `count` times, overlapping ones counted (file `08` T3). */
export function ambiguousMatch(edit: number, count: number): DomainError {
  return new DomainError("AMBIGUOUS_MATCH", `the passage of edit ${edit} occurs ${count} times in the description`, "Send a longer passage that occurs once.", {
    fields: { edit, count },
  });
}

/** Refuses every write while work is paused; only the user can resume. */
export function workPaused(): DomainError {
  return new DomainError(
    "WORK_PAUSED",
    "work is paused in MindStream, and nothing can be changed while it is paused",
    `Only the user can resume work, in the MindStream sidebar: "Resume work" on the note, or "✓ Work paused - click to resume" in the More menu.`
  );
}
