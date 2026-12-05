/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "fs";
import * as path from "path";
import { ItemsStore } from "./itemsStore";
import { TypesRegistry } from "./typesRegistry";
import { CategoriesRegistry } from "./categoriesRegistry";
import { DATA_FILE_LABEL, IStorage, StorageError, normalizeData } from "./storage";
import { buildMarkdownExport, buildWeeklyReportText, validateImportData } from "./export";
import { MergeSummary, planMerge } from "./importMerge";
import { createImportBackup, removeImportBackup } from "./importBackup";
import { MindStreamData } from "./models";
import { buildWeeklyReport } from "./report";

/** Minimal stand-in for `vscode.Uri` so command logic stays free of the `vscode` module. */
export interface UriLike {
  fsPath: string;
}

/** I/O surface the command handlers depend on (injected for testability). */
export interface CommandsDeps {
  readonly workspacePath: string | undefined;
  /** Folder that receives the backup made before an import (`~/.mindstream-notes`). */
  readonly importBackupDir: string;
  joinPath(basePath: string, fileName: string): UriLike;
  showSaveDialog(defaultUri: UriLike | undefined, filters: Record<string, string[]>): Promise<UriLike | undefined>;
  showOpenDialog(): Promise<UriLike[] | undefined>;
  showWarningMessage(message: string, options: { modal: boolean } | undefined, ...items: string[]): Promise<string | undefined>;
  showInformationMessage(message: string): Promise<unknown>;
  showErrorMessage(message: string): Promise<unknown>;
  executeCommand(command: string): Promise<unknown>;
}

async function saveDialog(deps: CommandsDeps, fileName: string, filters: Record<string, string[]>): Promise<UriLike | undefined> {
  const defaultUri = deps.workspacePath ? deps.joinPath(deps.workspacePath, fileName) : undefined;
  return deps.showSaveDialog(defaultUri, filters);
}

export async function requireWorkspace(deps: CommandsDeps): Promise<void> {
  const pick = await deps.showWarningMessage("MindStream: Open a folder (project) first to start recording notes.", undefined, "Open Folder");
  if (pick === "Open Folder") {
    await deps.executeCommand("vscode.openFolder");
  }
}

export async function exportMarkdown(deps: CommandsDeps, items: ItemsStore, types: TypesRegistry, categories: CategoriesRegistry): Promise<void> {
  const all = items.list(true);
  if (all.length === 0) {
    await deps.showInformationMessage("MindStream: There are no notes to export.");
    return;
  }
  const lines = buildMarkdownExport(items, types, categories);
  const uri = await saveDialog(deps, "mindstream-notes.md", { Markdown: ["md"] });
  if (!uri) {
    return;
  }
  fs.writeFileSync(uri.fsPath, lines.join("\n"), "utf8");
  await deps.showInformationMessage(`MindStream: Exported ${all.length} note(s) to Markdown.`);
}

export async function exportJson(deps: CommandsDeps, storage: IStorage): Promise<void> {
  const uri = await saveDialog(deps, "mindstream-data.json", { JSON: ["json"] });
  if (!uri) {
    return;
  }
  fs.writeFileSync(uri.fsPath, JSON.stringify(storage.getData(), null, 2), "utf8");
  await deps.showInformationMessage("MindStream: Exported data to JSON.");
}

/**
 * Imports a JSON data file. `Merge` (see `planMerge`) matches types and
 * categories by name, adds what is missing, keeps the current Work Pause note,
 * and, for a note with a current id and a visible difference, keeps the one
 * changed last. It asks nothing beyond Merge or Replace. `Replace` swaps in the file's data, including its Work Pause
 * note (always imported as not paused). Everything is computed in memory and
 * written once; right before that write, a project with at least one note is
 * backed up to `importBackupDir` (a failed backup stops the import, and a
 * failed write removes the backup). Does nothing while the Work Pause lock is
 * on. While the data file cannot be saved, it explains why and changes nothing.
 */
export async function importJson(deps: CommandsDeps, storage: IStorage, refresh: () => void): Promise<void> {
  if (storage.getData().workPauseNote?.paused === true) {
    return;
  }
  const problem = storage.getProblem();
  if (problem) {
    await deps.showErrorMessage(`MindStream: Import is not possible right now. ${problem.message} Nothing was changed. ${problem.howToFix}`);
    return;
  }
  const uris = await deps.showOpenDialog();
  if (!uris || uris.length === 0) {
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(uris[0].fsPath, "utf8"));
  } catch (err) {
    await deps.showErrorMessage(`MindStream: Could not read the selected file: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  const check = validateImportData(parsed);
  if (!check.ok) {
    await deps.showErrorMessage(`MindStream: The selected file is not a MindStream data file: ${check.reason}. Nothing was changed.`);
    return;
  }
  const incoming = normalizeData(parsed);
  // An import never turns the lock on: the user must not be locked out by a file.
  if (incoming.workPauseNote) {
    incoming.workPauseNote = { ...incoming.workPauseNote, paused: false };
  }
  const current = storage.getData();
  const preview = planMerge(current, incoming).summary;
  const report = [
    "MindStream - Import JSON",
    "",
    `Current: ${current.items.length} notes, ${current.types.length} types, ${current.categories.length} categories`,
    `Imported: ${incoming.items.length} notes, ${incoming.types.length} types, ${incoming.categories.length} categories`,
    "",
    `Merge: ${describeMergePreview(preview)}`,
    "Replace: swaps all current data for the file's.",
    ...(current.items.length > 0 ? ["", `Your current notes are backed up to ${deps.importBackupDir} before the import.`] : []),
  ].join("\n");
  const choice = await deps.showWarningMessage(report, { modal: true }, "Merge", "Replace");
  if (choice !== "Merge" && choice !== "Replace") {
    return;
  }

  // Read again: the data may have been reloaded while the dialog was open.
  const latest = storage.getData();
  let next: MindStreamData = incoming;
  let summary: MergeSummary | undefined;
  if (choice === "Merge") {
    const plan = planMerge(latest, incoming);
    if (!mergeChangesAnything(plan.summary)) {
      await deps.showInformationMessage("MindStream: Nothing to merge. Everything in the file is already here, so nothing was changed.");
      return;
    }
    next = plan.data;
    summary = plan.summary;
  }

  let backup: string | undefined;
  if (latest.items.length > 0) {
    try {
      backup = createImportBackup({
        backupDir: deps.importBackupDir,
        workspaceDir: deps.workspacePath ?? "workspace",
        dataFile: deps.workspacePath ? path.join(deps.workspacePath, ...DATA_FILE_LABEL.split("/")) : "",
        data: latest,
      });
    } catch (err) {
      await deps.showErrorMessage(
        `MindStream: Import stopped: a backup of the current notes could not be saved in ${deps.importBackupDir} (${err instanceof Error ? err.message : String(err)}). Nothing was changed. Check that the folder is writable, then try again.`
      );
      return;
    }
  }
  try {
    storage.saveData(next);
  } catch (err) {
    if (backup) {
      // Nothing was changed, so the backup is not needed.
      removeImportBackup(backup);
    }
    if (err instanceof StorageError) {
      await deps.showErrorMessage(`MindStream: ${err.message}`);
      return;
    }
    throw err;
  }
  refresh();
  const parts = [summary ? `MindStream: Imported and merged data. ${describeMergeResult(summary)}` : "MindStream: Replaced data with the imported file."];
  if (backup) {
    parts.push(`A backup of your notes from before the import is in ${backup}.`);
  }
  await deps.showInformationMessage(parts.join(" "));
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** What Merge would do, for the import dialog. */
function describeMergePreview(s: MergeSummary): string {
  const parts = [`adds ${count(s.notesAdded, "note", "notes")}, ${count(s.typesAdded, "type", "types")}, and ${count(s.categoriesAdded, "category", "categories")}`];
  if (s.notesUpdated > 0) {
    parts.push(`updates ${count(s.notesUpdated, "note", "notes")} with the newer version from the file`);
  }
  if (s.notesKept > 0) {
    parts.push(`keeps your version of ${count(s.notesKept, "note", "notes")} changed more recently here`);
  }
  parts.push(`${count(s.notesUnchanged, "note is", "notes are")} already here`);
  parts.push(`${count(s.typesMatched + s.categoriesMatched, "type or category is", "types and categories are")} already here by name`);
  return `${parts.join("; ")}.`;
}

function mergeChangesAnything(s: MergeSummary): boolean {
  return s.notesAdded + s.typesAdded + s.categoriesAdded + s.notesUpdated > 0;
}

/** What Merge did, for the closing message. */
function describeMergeResult(s: MergeSummary): string {
  const parts = [`Added ${count(s.notesAdded, "note", "notes")}, ${count(s.typesAdded, "type", "types")}, and ${count(s.categoriesAdded, "category", "categories")}.`];
  if (s.notesUpdated > 0) {
    parts.push(`Updated ${count(s.notesUpdated, "note", "notes")} with the newer version from the file.`);
  }
  if (s.notesKept > 0) {
    parts.push(`Kept your version of ${count(s.notesKept, "note", "notes")} changed more recently here.`);
  }
  return parts.join(" ");
}

export async function exportWeeklyReport(deps: CommandsDeps, items: ItemsStore): Promise<void> {
  const report = buildWeeklyReport(items);
  const lines = buildWeeklyReportText(report);
  const uri = await saveDialog(deps, `weekly-report-${report.weekLabel}.md`, { Markdown: ["md"] });
  if (!uri) {
    return;
  }
  fs.writeFileSync(uri.fsPath, lines.join("\n"), "utf8");
  await deps.showInformationMessage("MindStream: Exported weekly report.");
}
