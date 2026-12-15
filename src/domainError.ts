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

export type DomainErrorCode = "WORK_PAUSED" | "NOT_FOUND" | "INVALID_INPUT" | "CONFLICT" | "DUPLICATE" | "LINK_INVALID";

/** Every code a refused MindStream write can carry. */
export const ERROR_CODES = ["WORK_PAUSED", "STORAGE_BLOCKED", "WRITE_FAILED", "NOT_FOUND", "INVALID_INPUT", "CONFLICT", "DUPLICATE", "LINK_INVALID", "NOTE_ARCHIVED"] as const;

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

/** The refusal for a note id that does not exist (any more). Shared by the service's lookup and the read layer. */
export function noteNotFound(id: unknown): DomainError {
  return new DomainError("NOT_FOUND", `the note no longer exists (id ${quoted(id)})`, "It may have been deleted elsewhere. Refresh the list and use a current note.");
}

/** Refuses every write while work is paused; only the user can resume. */
export function workPaused(): DomainError {
  return new DomainError(
    "WORK_PAUSED",
    "work is paused in MindStream, and nothing can be changed while it is paused",
    `Only the user can resume work, in the MindStream sidebar: "Resume work" on the note, or "✓ Work paused - click to resume" in the More menu.`
  );
}
