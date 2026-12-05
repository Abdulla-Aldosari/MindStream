/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { DATA_VERSION } from "./models";
import { DATA_FILE_LABEL, StorageProblem } from "./storage";

/**
 * The data file lock: while the data file was written by a newer MindStream,
 * this version can neither read nor write it, so the sidebar shows only a
 * notice and every action that uses the notes is hidden and refused. Pure
 * rules (no `vscode`), so they are unit-tested directly.
 */

/** VS Code context key that is true while the data file is from a newer MindStream (drives `when` clauses). */
export const DATA_FILE_LOCK_CONTEXT_KEY = "mindstream.dataFileNewer";

/** The FAQ section that explains the lock. Absolute, so it opens the same page from anywhere. */
export const NEWER_DATA_FILE_HELP_URL = "https://github.com/Abdulla-Aldosari/MindStream/blob/main/docs/faqs.md#the-data-file-is-from-a-newer-version-of-mindstream";

/** What the sidebar's notice shows. Every text is written by the page with `textContent`. */
export interface DataFileLockView {
  title: string;
  /** Why MindStream stopped, and that this protects the file. */
  reason: string[];
  /** The two ways out, one per line. */
  options: string[];
  helpLabel: string;
  helpUrl: string;
}

/** The notice for this storage problem, or `undefined` when the data file is not from a newer MindStream. */
export function dataFileLockOf(problem: StorageProblem | undefined): DataFileLockView | undefined {
  if (problem?.kind !== "newer") {
    return undefined;
  }
  const version = problem.fileVersion ?? DATA_VERSION + 1;
  return {
    title: `MindStream is stopped: the data file ${DATA_FILE_LABEL} is from a newer version (v${version})`,
    reason: [
      `The data file was written by a newer version of MindStream (data version ${version}). This version reads up to data version ${DATA_VERSION}.`,
      "This keeps your notes safe: MindStream does not read or change the file.",
    ],
    options: ["Update MindStream to the latest version.", `Or move the file to a safe place and start again without it: a new file is created with your first note.`],
    helpLabel: "More details",
    helpUrl: NEWER_DATA_FILE_HELP_URL,
  };
}

/** Webview messages that still work while the data file is locked: everything else is ignored. */
const ALLOWED_WHILE_LOCKED: ReadonlySet<string> = new Set(["refresh"]);

export function isAllowedDuringDataFileLock(messageType: string): boolean {
  return ALLOWED_WHILE_LOCKED.has(messageType);
}

/**
 * Wraps a command handler so it does nothing while the data file is locked.
 * The `when` clauses in package.json hide the commands; this covers running one
 * by id (another extension, a user keybinding).
 */
export function guardWhenDataFileLocked(isLocked: () => boolean) {
  return <A extends unknown[], R>(handler: (...args: A) => R) =>
    (...args: A): R | undefined =>
      isLocked() ? undefined : handler(...args);
}
