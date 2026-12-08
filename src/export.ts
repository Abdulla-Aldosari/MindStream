/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { DATA_VERSION, MindStreamItem, STATUS_LABEL } from "./models";
import { ItemsStore } from "./itemsStore";
import { TypesRegistry } from "./typesRegistry";
import { CategoriesRegistry } from "./categoriesRegistry";
import { formatDate, WeeklyReportData } from "./report";

export { STATUS_LABEL };

/**
 * U+3164 (Hangul Filler) is a letter, not white space, so a paragraph made only of it is kept
 * by every Markdown reader and shows as an empty line. It does not depend on trailing spaces
 * or on HTML, which tools often strip.
 */
const SPACER = "\u3164";
/** Empty paragraphs written between one note and the next. */
const SPACER_PARAGRAPHS = 3;

/** What to include in the Markdown export; with no options every note is exported as it is stored. */
export interface MarkdownExportOptions {
  /** The notes to write, in order. Defaults to every note, archived ones included. */
  notes?: readonly MindStreamItem[];
}

/**
 * Builds the Markdown export content (a list of lines) for the chosen notes, all of them by default.
 * The text of a title, a description, or a task is written exactly as it is stored: it is never changed.
 */
export function buildMarkdownExport(items: ItemsStore, types: TypesRegistry, categories: CategoriesRegistry, options: MarkdownExportOptions = {}): string[] {
  const all = options.notes ?? items.list(true);
  const lines: string[] = ["# MindStream Notes", ""];
  for (const [index, it] of all.entries()) {
    if (index > 0) {
      for (let n = 0; n < SPACER_PARAGRAPHS; n += 1) {
        lines.push(SPACER, "");
      }
    }
    lines.push(`## [${types.label(it.typeId)}] ${it.title}`);
    lines.push(`- Status: ${STATUS_LABEL[it.status]}`);
    lines.push(`- Category: ${categories.label(it.categoryId)}`);
    lines.push(`- Created: ${formatDate(it.createdAt)}`);
    if (it.completedAt) {
      lines.push(`- Completed: ${formatDate(it.completedAt)}`);
    }
    if (it.canceledAt) {
      lines.push(`- Canceled: ${formatDate(it.canceledAt)}`);
    }
    if (it.archived) {
      lines.push("- Archived");
    }
    if (it.description) {
      lines.push("");
      lines.push(it.description);
    }
    if (it.tasks?.length) {
      lines.push("");
      for (const task of it.tasks) {
        lines.push(`- [${task.completed ? "x" : " "}] ${task.title}`);
      }
    }
    lines.push("");
    lines.push("---");
    lines.push("");
  }
  return lines;
}

/** Builds the weekly report export content (a list of lines). */
export function buildWeeklyReportText(report: WeeklyReportData): string[] {
  const lines: string[] = [
    `MindStream Weekly Report — Week of ${report.weekLabel}`,
    "",
    `Created this week:   ${report.createdCount} notes`,
    `Completed this week: ${report.completedCount} notes`,
    `Currently in progress: ${report.inProgressCount} notes`,
    `Archived this week:  ${report.archivedCount} notes`,
    "",
  ];
  if (report.completed.length) {
    lines.push("Completed:");
    for (const it of report.completed) {
      lines.push(`- ${it.title}`);
    }
    lines.push("");
  }
  if (report.inProgress.length) {
    lines.push("In progress:");
    for (const it of report.inProgress) {
      lines.push(`- ${it.title}`);
    }
    lines.push("");
  }
  return lines;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasStrings(entry: unknown, keys: string[]): boolean {
  return isRecord(entry) && keys.every((key) => typeof entry[key] === "string");
}

/**
 * Checks that parsed JSON really is a MindStream data file before anything is
 * offered to the user. Any JSON object is otherwise accepted by
 * `normalizeData`, which would let an unrelated file (for example VS Code's
 * settings.json) replace every note. One bad entry rejects the whole file, so
 * no note is dropped silently.
 */
export function validateImportData(parsed: unknown): { ok: true } | { ok: false; reason: string } {
  if (!isRecord(parsed)) {
    return { ok: false, reason: "it does not contain a data object" };
  }
  if (typeof parsed.version === "number" && parsed.version > DATA_VERSION) {
    return { ok: false, reason: `it was exported by a newer version of MindStream (data version ${parsed.version}). Update MindStream first` };
  }
  const sections: { key: "types" | "categories" | "items"; fields: string[] }[] = [
    { key: "types", fields: ["id", "label"] },
    { key: "categories", fields: ["id", "label"] },
    { key: "items", fields: ["id", "typeId", "categoryId", "title"] },
  ];
  for (const { key, fields } of sections) {
    const list = parsed[key];
    if (!Array.isArray(list)) {
      return { ok: false, reason: `it has no "${key}" list` };
    }
    const bad = list.findIndex((entry) => !hasStrings(entry, fields));
    if (bad !== -1) {
      return { ok: false, reason: `entry ${bad + 1} of "${key}" is missing one of: ${fields.join(", ")}` };
    }
  }
  return { ok: true };
}
