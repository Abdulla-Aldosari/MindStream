/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { DomainError, MindStreamErrorCode, errorCodeOf } from "../domainError";
import { ArchivedNoteError } from "../itemsStore";
import { GENERIC_AGENT_STORAGE_REFUSAL, StorageError } from "../storage";
import { ToolFailure } from "./mcpTypes";

/**
 * The next step an automated caller gets for a code whose step does not depend
 * on where the refusal was raised. The other codes keep the step written where
 * the refusal was created (input, link and storage refusals).
 */
const AGENT_FIX: Partial<Record<MindStreamErrorCode, string>> = {
  WORK_PAUSED: "Tell the user; do not retry, and do not ask them to resume.",
  NOT_FOUND: "Get current ids from list_notes or list_types_and_categories.",
  CONFLICT: "Read the note again, then redo your change on what you read.",
  DUPLICATE: "Use the existing entry, or pick another name.",
  NOTE_ARCHIVED: "Tell the user; unarchive with set_note_archived only if they ask.",
};

/** A refusal's reason ("the note ... is archived") as the sentence a caller reads. */
export function asSentence(reason: string): string {
  const text = reason.trim();
  const capital = `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

/**
 * Turns a refusal into the result an agent receives: the stable code, the
 * reason, the next step, and the bounded fields of the code. The values come
 * from where the refusal was created, never from parsing its joined message.
 * Any other error is rethrown, so a bug is never reported as a refusal.
 */
export function toToolError(err: unknown): ToolFailure {
  const code = errorCodeOf(err);
  if (!code) {
    throw err;
  }
  if (err instanceof StorageError) {
    // Worded for an agent: it never names the data file or carries a path or file content.
    const refusal = err.agentRefusal ?? GENERIC_AGENT_STORAGE_REFUSAL;
    return { ok: false, code, message: refusal.message, fix: refusal.fix };
  }
  if (err instanceof DomainError || err instanceof ArchivedNoteError) {
    const failure: ToolFailure = { ok: false, code, message: asSentence(err.reason), fix: AGENT_FIX[code] ?? err.fix };
    if (err instanceof DomainError && err.fields) {
      failure.fields = { ...err.fields };
    }
    return failure;
  }
  // Another error that carries a known code: its wording was not made for an agent, so it is not passed on.
  return { ok: false, code, message: "MindStream refused the call.", fix: "Tell the user." };
}
