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
import { DomainError } from "./domainError";
import { buildMarkdownExport, buildWeeklyReportText, validateImportData } from "./export";
import { filterNotes } from "./exportSelection";
import { DONT_SHOW_AGAIN, checkNotes } from "./markdownCheck";
import { MergePlan, MergeSummary, findDuplicateLabels, planForeignMerge, planMerge } from "./importMerge";
import { createImportBackup, removeImportBackup } from "./importBackup";
import { MINDSTREAM_STATUSES, MindStreamData, MindStreamItem, MindStreamStatus, STATUS_LABEL } from "./models";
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
  showSaveDialog(defaultUri: UriLike | undefined, filters: Record<string, string[]>, title?: string): Promise<UriLike | undefined>;
  /** Asks whether to export every note or to choose what to export; `undefined` when the user cancels. */
  pickExportScope(): Promise<ExportScope | undefined>;
  /** A multi-select list; resolves to the ids of the ticked choices, or `undefined` when the user cancels. */
  pickMany(title: string, choices: PickChoice[]): Promise<string[] | undefined>;
  /** The value of `mindstream.markdownCheck.warn`, read at the moment of the export. */
  markdownCheckEnabled(): boolean;
  /** Turns `mindstream.markdownCheck.warn` off (the "Don't show again" button of the warning). */
  disableMarkdownCheck(): Promise<void>;
  showOpenDialog(): Promise<UriLike[] | undefined>;
  showWarningMessage(message: string, options: { modal: boolean } | undefined, ...items: string[]): Promise<string | undefined>;
  showInformationMessage(message: string): Promise<unknown>;
  showErrorMessage(message: string): Promise<unknown>;
  executeCommand(command: string): Promise<unknown>;
}

/** Export every note as it is stored, or let the user choose which notes to export. */
export type ExportScope = "everything" | "custom";

/** One choice of a multi-select list. */
export interface PickChoice {
  id: string;
  label: string;
  picked: boolean;
  /** Short text after the label, on the same line. */
  description?: string;
  /** A line of its own under the label, for the explanation. */
  detail?: string;
}

/** The id of the "Include archived notes" choice in the status list. */
export const INCLUDE_ARCHIVED_CHOICE = "archived";

/** The buttons of the warning shown before a Markdown export that has problems. */
export const EXPORT_ANYWAY = "Export anyway";
/** The most notes the warning names; the rest are counted. */
const MAX_WARNED_NOTES = 5;

async function saveDialog(deps: CommandsDeps, fileName: string, filters: Record<string, string[]>, title?: string): Promise<UriLike | undefined> {
  const defaultUri = deps.workspacePath ? deps.joinPath(deps.workspacePath, fileName) : undefined;
  return deps.showSaveDialog(defaultUri, filters, title);
}

export async function requireWorkspace(deps: CommandsDeps): Promise<void> {
  const pick = await deps.showWarningMessage("MindStream: Open a folder (project) first to start recording notes.", undefined, "Open Folder");
  if (pick === "Open Folder") {
    await deps.executeCommand("vscode.openFolder");
  }
}

/**
 * Exports notes to a Markdown file. The user first picks "Everything" (every note, archived ones
 * included) or "Custom", which asks for the statuses (and whether to include archived notes), then the
 * types and the categories that the notes use. With `mindstream.markdownCheck.warn` on, a warning lists
 * the notes whose text a Markdown preview hides or changes; the user exports anyway or cancels. The text
 * of a note is never changed. Cancelling any step, or a choice that matches no note, writes nothing. The
 * count of notes shows in the title of the save dialog.
 */
export async function exportMarkdown(deps: CommandsDeps, items: ItemsStore, types: TypesRegistry, categories: CategoriesRegistry): Promise<void> {
  const all = items.list(true);
  if (all.length === 0) {
    await deps.showInformationMessage("MindStream: There are no notes to export.");
    return;
  }
  const scope = await deps.pickExportScope();
  if (!scope) {
    return;
  }
  let chosen: readonly MindStreamItem[] = all;
  if (scope === "custom") {
    const picked = await pickNotes(deps, all, types, categories);
    if (!picked) {
      return;
    }
    chosen = picked;
  }
  if (chosen.length === 0) {
    await deps.showInformationMessage("MindStream: No notes match your choice, so nothing was exported.");
    return;
  }
  if (deps.markdownCheckEnabled() && !(await confirmMarkdownProblems(deps, chosen))) {
    return;
  }
  const lines = buildMarkdownExport(items, types, categories, { notes: chosen });
  const uri = await saveDialog(deps, "mindstream-notes.md", { Markdown: ["md"] }, `MindStream: ${count(chosen.length, "note", "notes")} will be exported`);
  if (!uri) {
    return;
  }
  fs.writeFileSync(uri.fsPath, lines.join("\n"), "utf8");
  await deps.showInformationMessage(`MindStream: Exported ${chosen.length} note(s) to Markdown.`);
}

/**
 * Warns, before the save dialog, about notes whose text a Markdown preview hides or changes. The notes are
 * written as they are either way: the user decides. Resolves to `false` when the user cancels the export.
 * "Don't show again" turns the setting off and exports.
 */
async function confirmMarkdownProblems(deps: CommandsDeps, chosen: readonly MindStreamItem[]): Promise<boolean> {
  const warnings = checkNotes(chosen);
  if (warnings.length === 0) {
    return true;
  }
  const shown = warnings.slice(0, MAX_WARNED_NOTES).map((w) => `- ${w.title}: ${w.problems[0]}${w.problems.length > 1 ? ` (+${w.problems.length - 1} more)` : ""}`);
  if (warnings.length > MAX_WARNED_NOTES) {
    shown.push(`- and ${warnings.length - MAX_WARNED_NOTES} more`);
  }
  const message = [`${count(warnings.length, "note has", "notes have")} Markdown that a preview hides or changes. They are exported as they are written.`, "", ...shown].join("\n");
  const choice = await deps.showWarningMessage(message, { modal: true }, EXPORT_ANYWAY, DONT_SHOW_AGAIN);
  if (choice === DONT_SHOW_AGAIN) {
    await deps.disableMarkdownCheck();
    return true;
  }
  return choice === EXPORT_ANYWAY;
}

/** The "Custom" steps of the Markdown export; `undefined` when the user cancels one of them. */
async function pickNotes(deps: CommandsDeps, all: readonly MindStreamItem[], types: TypesRegistry, categories: CategoriesRegistry): Promise<MindStreamItem[] | undefined> {
  const statusChoices: PickChoice[] = [
    ...MINDSTREAM_STATUSES.map((status) => ({ id: status, label: STATUS_LABEL[status], picked: true })),
    { id: INCLUDE_ARCHIVED_CHOICE, label: "Include archived notes", picked: false, description: "Archived notes are left out unless this is ticked" },
  ];
  const statusIds = await deps.pickMany("Export Markdown: which statuses?", statusChoices);
  if (!statusIds) {
    return undefined;
  }
  let typeIds: string[] | undefined;
  const usedTypes = types.list().filter((t) => all.some((n) => n.typeId === t.id));
  if (usedTypes.length > 1) {
    typeIds = await deps.pickMany(
      "Export Markdown: which types?",
      usedTypes.map((t) => ({ id: t.id, label: t.label, picked: true }))
    );
    if (!typeIds) {
      return undefined;
    }
  }
  let categoryIds: string[] | undefined;
  const usedCategories = categories.list().filter((c) => all.some((n) => n.categoryId === c.id));
  if (usedCategories.length > 1) {
    categoryIds = await deps.pickMany(
      "Export Markdown: which categories?",
      usedCategories.map((c) => ({ id: c.id, label: c.label, picked: true }))
    );
    if (!categoryIds) {
      return undefined;
    }
  }
  return filterNotes(all, {
    statuses: statusIds.filter((id): id is MindStreamStatus => (MINDSTREAM_STATUSES as readonly string[]).includes(id)),
    typeIds,
    categoryIds,
    includeArchived: statusIds.includes(INCLUDE_ARCHIVED_CHOICE),
  });
}

/**
 * Exports the data to a JSON file. When the data file does not hold the project's `workspaceID` yet,
 * the project is saved first through every write refusal (`storeWorkspaceId`, see
 * `NotesService.storeWorkspaceId`), so the export carries the id the project keeps: a refused save
 * writes no export, and an export that fails after that save says that the save was done. An export
 * never saves the project in any other case.
 */
export async function exportJson(deps: CommandsDeps, storage: IStorage, storeWorkspaceId: () => boolean): Promise<void> {
  const uri = await saveDialog(deps, "mindstream-data.json", { JSON: ["json"] });
  if (!uri) {
    return;
  }
  let saved = false;
  if (!storage.isWorkspaceIdStored()) {
    try {
      saved = storeWorkspaceId();
    } catch (err) {
      if (err instanceof StorageError || err instanceof DomainError) {
        await deps.showErrorMessage(`MindStream: Nothing was exported: the project must be saved once before its first export, and it could not be saved. ${err.message}`);
        return;
      }
      throw err;
    }
  }
  try {
    fs.writeFileSync(uri.fsPath, JSON.stringify(storage.getData(), null, 2), "utf8");
  } catch (err) {
    if (!saved) {
      throw err;
    }
    await deps.showErrorMessage(`MindStream: Project identity saved; export failed: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  await deps.showInformationMessage("MindStream: Exported data to JSON.");
}

/** Why Import is refused while an agent writes a note's description (file `13` § 3 text). */
function importLockedMessage(title: string): string {
  return `MindStream: Import is not possible right now. An AI agent is writing the description of "${title}". Nothing was changed. Wait for it to finish, or cancel it from the bar at the bottom of the sidebar.`;
}

/**
 * Imports a JSON data file (file `04` I5). The file must pass every load rule
 * (`validateImportData`) before anything is shown. `Merge` of a file with this
 * project's `workspaceID` (see `planMerge`) matches types and categories by
 * name, adds what is missing, keeps the current Work Pause note, and, for a
 * note with a current id and a visible difference, keeps the one changed last.
 * `Merge` of a file from another project, or with no `workspaceID`, only adds,
 * with new ids (`planForeignMerge`); the dialog says so before the choice. It
 * asks nothing beyond Merge or Replace. `Replace` swaps in the file's notes,
 * types, categories and Work Pause note (always imported as not paused), with
 * the file's ids, and keeps the project's own `workspaceID`. The file's `rev`
 * counters are ignored in both modes. Everything is computed in memory and
 * written once. After the dialog, Work Pause and the storage state are checked
 * again on the latest data, with the note locks (an open agent upload refuses the
 * whole import, file `04` I5 and file `13` K9, also before the dialog so the user
 * is never asked for nothing); then a project with at least one note is backed up
 * to `importBackupDir` (a failed backup stops the import, and a failed write
 * removes the backup). Does nothing while the Work Pause lock is on. While the
 * data file cannot be saved, it explains why and changes nothing.
 */
export async function importJson(deps: CommandsDeps, storage: IStorage, refresh: () => void, lockedNoteTitle: () => string | undefined = () => undefined): Promise<void> {
  if (storage.getData().workPauseNote?.paused === true) {
    return;
  }
  const problem = storage.getProblem();
  if (problem) {
    await deps.showErrorMessage(`MindStream: Import is not possible right now. ${problem.message} Nothing was changed. ${problem.howToFix}`);
    return;
  }
  const locked = lockedNoteTitle();
  if (locked !== undefined) {
    await deps.showErrorMessage(importLockedMessage(locked));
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
  // Read from the file before normalizing, which creates a missing one.
  const rawWorkspaceId = (parsed as { workspaceID?: unknown }).workspaceID;
  const fileWorkspaceId = typeof rawWorkspaceId === "string" ? rawWorkspaceId : undefined;
  const incoming = normalizeData(parsed);
  // An import never turns the lock on: the user must not be locked out by a file.
  if (incoming.workPauseNote) {
    incoming.workPauseNote = { ...incoming.workPauseNote, paused: false };
  }
  const current = storage.getData();
  const plan = (target: MindStreamData): MergePlan => (fileWorkspaceId === target.workspaceID ? planMerge(target, incoming) : planForeignMerge(target, incoming));
  const preview = plan(current).summary;
  const foreign =
    fileWorkspaceId === current.workspaceID
      ? []
      : [
          "",
          fileWorkspaceId === undefined
            ? "This file has no workspaceID and will be treated as another project: Merge adds all its notes as new notes."
            : "This file comes from another project (another workspaceID): Merge adds all its notes as new notes.",
        ];
  const report = [
    "MindStream - Import JSON",
    "",
    `Current: ${current.items.length} notes, ${current.types.length} types, ${current.categories.length} categories`,
    `Imported: ${incoming.items.length} notes, ${incoming.types.length} types, ${incoming.categories.length} categories`,
    "",
    `Merge: ${describeMergePreview(preview)}`,
    "Replace: swaps all current data for the file's.",
    ...foreign,
    ...(current.items.length > 0 ? ["", `Your current notes are backed up to ${deps.importBackupDir} before the import.`] : []),
  ].join("\n");
  const choice = await deps.showWarningMessage(report, { modal: true }, "Merge", "Replace");
  if (choice !== "Merge" && choice !== "Replace") {
    return;
  }

  // Checked again on the latest data: the file may have changed, or work been paused, while the dialog was open.
  if (storage.reloadIfExternal()) {
    refresh();
  }
  if (storage.getData().workPauseNote?.paused === true) {
    await deps.showErrorMessage("MindStream: Import stopped: work was paused while the dialog was open. Nothing was changed.");
    return;
  }
  const latestProblem = storage.getProblem();
  if (latestProblem) {
    await deps.showErrorMessage(`MindStream: Import is not possible right now. ${latestProblem.message} Nothing was changed. ${latestProblem.howToFix}`);
    return;
  }
  // An agent may have opened an upload while the dialog was open: Import can replace that note.
  const lockedNow = lockedNoteTitle();
  if (lockedNow !== undefined) {
    await deps.showErrorMessage(importLockedMessage(lockedNow));
    return;
  }
  const latest = storage.getData();
  // Replace keeps the file's ids and this project's own identity.
  let next: MindStreamData = { ...incoming, workspaceID: latest.workspaceID };
  let summary: MergeSummary | undefined;
  if (choice === "Merge") {
    const duplicate = fileWorkspaceId === latest.workspaceID ? undefined : findDuplicateLabels(latest);
    if (duplicate) {
      const kinds = duplicate.kind === "type" ? "types" : "categories";
      await deps.showErrorMessage(
        `MindStream: Merge stopped: two ${kinds} here have the same name ("${duplicate.labels[0]}" and "${duplicate.labels[1]}"), so the file's ${kinds} cannot be matched to them. Nothing was changed. Rename one of them, then import again.`
      );
      return;
    }
    const merged = plan(latest);
    if (!mergeChangesAnything(merged.summary)) {
      await deps.showInformationMessage("MindStream: Nothing to merge. Everything in the file is already here, so nothing was changed.");
      return;
    }
    next = merged.data;
    summary = merged.summary;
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
    // The file's `rev` counters are ignored: a new id gets 1, a note whose visible content (its link
    // included) changes gets its current `rev` + 1, and any other note keeps its current `rev`.
    storage.saveData(next, { linkChangesCount: true });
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
