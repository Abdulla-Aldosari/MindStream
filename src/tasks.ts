/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamTask } from "./models";

/** Longest task title a user can enter, in characters. A longer one is refused, never cut. */
export const MAX_TASK_TITLE = 500;

function cleanTasks(raw: unknown, keepExtraFields: boolean): MindStreamTask[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const tasks: MindStreamTask[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const { title, completed } = entry as { title?: unknown; completed?: unknown };
    if (typeof title !== "string") {
      continue;
    }
    // Never cut: a title over `MAX_TASK_TITLE` is refused where it is entered
    // (`cleanTasks` in noteInput.ts), and one read from the data file stays whole.
    const clean = title.replace(/\s*[\r\n]+\s*/g, " ").trim();
    if (!clean) {
      continue;
    }
    tasks.push(keepExtraFields ? { ...entry, title: clean, completed: completed === true } : { title: clean, completed: completed === true });
  }
  return tasks.length ? tasks : undefined;
}

/**
 * Cleans a raw task list (from the webview or an editor request): keeps
 * entries whose `title` is a string, trims it and folds line breaks into
 * spaces (a title is a single line), drops empty titles, and reads
 * `completed` as true only when it is exactly `true`. It never cuts a title:
 * the length limit is checked by the caller, which refuses. Only `title` and
 * `completed` survive, so a caller can never inject other keys. Returns
 * `undefined` when no task is left, so the caller removes the key.
 */
export function sanitizeTasks(raw: unknown): MindStreamTask[] | undefined {
  return cleanTasks(raw, false);
}

/**
 * The same cleaning for a task list read from the data file. Fields this
 * version does not know (written by a newer MindStream) are kept, so saving
 * the file again never deletes them.
 */
export function normalizeStoredTasks(raw: unknown): MindStreamTask[] | undefined {
  return cleanTasks(raw, true);
}
