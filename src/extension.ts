/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { createWorkspaceStorage } from "./workspaceStorage";
import { BACKUP_FOLDER_NAME } from "./importBackup";
import { ItemsStore } from "./itemsStore";
import { TypesRegistry } from "./typesRegistry";
import { CategoriesRegistry } from "./categoriesRegistry";
import { EmojiMemento, EmojiRegistry } from "./emojiRegistry";
import { UiPrefsMemento, UiPrefsRegistry } from "./uiPrefs";
import { SidebarProvider, VIEW_TYPE } from "./sidebarProvider";
import { LinkTracker } from "./linkTracker";
import { createLinkFiles, createLinkFromActiveEditor, registerLinkTracking, registerSelectionContext } from "./linkIntegration";
import { buildWeeklyReport } from "./report";
import { IStorage, StorageProblem, describeStorageTransition } from "./storage";
import { debounce } from "./util";
import { CommandsDeps, exportJson, exportMarkdown, exportWeeklyReport, importJson, requireWorkspace } from "./commands";
import { WorkPauseStore } from "./workPauseStore";
import { NotesService } from "./notesService";
import { normalizePriorityStyle } from "./priority";
import { DescriptionEditor } from "./descriptionEditor";
import { NotePreviewEditor } from "./notePreviewEditor";
import { MARKDOWN_CHECK_SETTING, isMarkdownCheckOn } from "./markdownCheck";
import { turnMarkdownCheckOff, warnAboutPreview } from "./markdownWarning";
import { MarkdownItLike, PREVIEW_LINE_BREAKS_SETTING, addNoteLineBreaks, isPreviewLineBreaksOn } from "./previewLineBreaks";
import { WorkPauseDocument } from "./workPauseDocument";
import { normalizeTabCloseBehavior } from "./noteFormSettings";
import { WORK_PAUSE_CONTEXT_KEY, guardWhenWorkPaused } from "./workPause";
import { DATA_FILE_LOCK_CONTEXT_KEY, dataFileLockOf, guardWhenDataFileLocked } from "./dataFileLock";
import { resolveWorkspaceFolder } from "./workspaceFolder";
import { McpController } from "./mcp/mcpController";
import { NO_PANEL_BUDGET } from "./mcp/connectPanelLogic";
import { McpConnectPanel } from "./mcpConnectPanel";
import { NotesQuery } from "./mcp/notesQuery";
import { Sweep } from "./mcp/sweep";

/** Milliseconds to coalesce bursts of filesystem-watcher events (e.g. the
 *  temp-file-then-rename write in `StorageService`) into a single reload. */
const WATCHER_DEBOUNCE_MS = 200;

/**
 * Shows a notification whenever the data file becomes unusable (saving is then
 * refused) or usable again. Call `check()` after every reload.
 */
function createStorageNotifier(storage: IStorage): { check(): void } {
  let last: StorageProblem | undefined;
  return {
    check() {
      const current = storage.getProblem();
      const notice = describeStorageTransition(last, current);
      last = current;
      if (notice?.level === "warning") {
        void vscode.window.showWarningMessage(notice.message);
      } else if (notice) {
        void vscode.window.showInformationMessage(notice.message);
      }
    },
  };
}

/**
 * Watches `.vscode/mindstream.data.json` for changes made outside this extension
 * instance (manual edits, `git checkout`/`pull`, dev scripts, another VS
 * Code window, etc.) and refreshes the sidebar when a genuine external
 * change is detected. `storage.reloadIfExternal()` ignores events that are
 * just an echo of this instance's own write. Deleting the file is watched too,
 * so removing a broken file turns saving back on at once.
 */
function watchDataFile(context: vscode.ExtensionContext, folder: vscode.WorkspaceFolder, storage: IStorage, onExternalChange: () => void): void {
  const pattern = new vscode.RelativePattern(folder, ".vscode/mindstream.data.json");
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  context.subscriptions.push(watcher);

  const handle = debounce(() => {
    if (storage.reloadIfExternal()) {
      onExternalChange();
    }
  }, WATCHER_DEBOUNCE_MS);

  context.subscriptions.push(watcher.onDidChange(handle));
  context.subscriptions.push(watcher.onDidCreate(handle));
  context.subscriptions.push(watcher.onDidDelete(handle));
}

let sidebar: SidebarProvider | undefined;
let mcp: McpController | undefined;

/**
 * Sidebar view provider shown when no folder is open:
 * displays a clear message asking the user to open a folder to start using it.
 */
class NoWorkspaceProvider implements vscode.WebviewViewProvider {
  resolveWebviewView(webviewView: vscode.WebviewView): void {
    webviewView.webview.options = { enableScripts: false };
    webviewView.webview.html = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { margin: 0; padding: 24px 16px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); }
    .box { text-align: center; padding: 16px; }
    .icon { font-size: 40px; margin-bottom: 8px; }
    h3 { margin: 0 0 8px; font-size: 14px; }
    p { margin: 0; color: var(--vscode-descriptionForeground); font-size: 12px; line-height: 1.7; }
  </style>
</head>
<body>
  <div class="box">
    <div class="icon">🧠</div>
    <h3>MindStream</h3>
    <p>Open a folder (project) to start recording your notes and ideas.</p>
    <p>Data is stored in <code>.vscode/mindstream.data.json</code> at the project root.</p>
  </div>
</body>
</html>`;
  }
}

/** What `activate()` returns: VS Code's Markdown extension reads `extendMarkdownIt` (`markdown.markdownItPlugins` in package.json). */
export interface MindStreamExports {
  extendMarkdownIt<T extends MarkdownItLike>(md: T): T;
}

/** The setting `mindstream.markdownPreview.lineBreaks`, read at every render of a preview. */
function previewLineBreaksOn(): boolean {
  return isPreviewLineBreaksOn(vscode.workspace.getConfiguration("mindstream").get<unknown>(PREVIEW_LINE_BREAKS_SETTING));
}

const markdownExports: MindStreamExports = {
  extendMarkdownIt: (md) => addNoteLineBreaks(md, previewLineBreaksOn),
};

export function activate(context: vscode.ExtensionContext): MindStreamExports {
  // Created once per extension lifetime. Pass it as a
  // constructor argument (dependency injection) to any class that needs to log.
  const outputChannel = vscode.window.createOutputChannel("MindStream");
  context.subscriptions.push(outputChannel);

  // The plugin reads the setting at each render, so open previews only need to redraw.
  // The built-in Markdown extension may be disabled: then there is nothing to redraw.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`mindstream.${PREVIEW_LINE_BREAKS_SETTING}`)) {
        void Promise.resolve(vscode.commands.executeCommand("markdown.preview.refresh")).catch(() => undefined);
      }
    })
  );

  const deps = createCommandsDeps();

  const folder = resolveWorkspaceFolder(vscode.workspace.workspaceFolders);

  if (!folder) {
    // No folder is open: show an explanatory message only, commands show an alert.
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(VIEW_TYPE, new NoWorkspaceProvider()));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.addNote", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.addNoteToLine", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.addNoteToLines", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.manageTypes", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.restoreDefaultTypes", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.manageCategories", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.exportMarkdown", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.exportJson", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.importJson", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.weeklyReport", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.exportWeeklyReport", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.refresh", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.workPause.pause", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.workPause.resume", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.mcp.regenerateToken", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.mcp.connect", () => requireWorkspace(deps)));
    context.subscriptions.push(vscode.commands.registerCommand("mindstream.mcp.copyRules", () => requireWorkspace(deps)));
    context.subscriptions.push(
      vscode.commands.registerCommand("mindstream.showSidebar", async () => {
        await vscode.commands.executeCommand("workbench.view.extension.mindstream");
      })
    );
    return markdownExports;
  }

  const storage = createWorkspaceStorage(folder);
  if (!storage) {
    return markdownExports;
  }
  const types = new TypesRegistry(storage);
  const items = new ItemsStore(storage);
  const categories = new CategoriesRegistry(storage);
  const storageNotifier = createStorageNotifier(storage);
  storageNotifier.check();
  /** Shows data that was just loaded again because the file changed outside this window. */
  const showOutsideChange = (): void => {
    storageNotifier.check();
    sidebar?.refresh();
  };

  const emojiMemento: EmojiMemento = {
    get: (key, defaultValue) => context.globalState.get(key, defaultValue),
    update: async (key, value) => {
      await context.globalState.update(key, value);
    },
  };
  const emoji = new EmojiRegistry(emojiMemento);

  const uiPrefsMemento: UiPrefsMemento = {
    get: (key, defaultValue) => context.globalState.get(key, defaultValue),
    update: async (key, value) => {
      await context.globalState.update(key, value);
    },
  };
  const uiPrefs = new UiPrefsRegistry(uiPrefsMemento);

  const isDevMode = context.extensionMode === vscode.ExtensionMode.Development;
  const linkFiles = createLinkFiles(folder.uri);
  const linkTracker = new LinkTracker(items, linkFiles, () => {
    const changed = storage.reloadIfExternal();
    if (changed) {
      showOutsideChange();
    }
    return changed;
  });
  const workPause = new WorkPauseStore(storage);
  const notesPriorityEnabled = () => normalizePriorityStyle(vscode.workspace.getConfiguration("mindstream").get<string>("priority.style")) !== "off";
  // Every change to the data, from the sidebar or any other caller, goes through this service.
  const notes = new NotesService({
    storage,
    items,
    types,
    categories,
    workPause,
    links: linkTracker,
    files: linkFiles,
    priorityEnabled: notesPriorityEnabled,
  });
  // Set before the view exists so global entry points (editor menu, keybinding)
  // already see the lock after a restart. The sidebar keeps it in sync afterwards.
  void vscode.commands.executeCommand("setContext", WORK_PAUSE_CONTEXT_KEY, workPause.isPaused());
  // A data file from a newer MindStream, or one that is not valid (the workspace is stopped): the sidebar shows only a notice and every action on the notes is hidden and refused.
  const dataFileLock = () => dataFileLockOf(storage.getProblem());
  void vscode.commands.executeCommand("setContext", DATA_FILE_LOCK_CONTEXT_KEY, dataFileLock() !== undefined);
  const unlessDataFileLocked = guardWhenDataFileLocked(() => dataFileLock() !== undefined);
  const unlessPaused = guardWhenWorkPaused(() => workPause.isPaused());
  // Every note command: refused while the data file is locked or work is paused.
  const unlessWorkPaused = <A extends unknown[], R>(handler: (...args: A) => R) => unlessDataFileLocked(unlessPaused(handler));
  const descriptionEditor = new DescriptionEditor(
    () => normalizeTabCloseBehavior(vscode.workspace.getConfiguration("mindstream").get<string>("descriptionTab.onClose")),
    warnAboutPreview
  );
  context.subscriptions.push(descriptionEditor);
  // A note's description in the Markdown preview: read-only, follows the data, unreadable while the notes are hidden.
  const notePreview = new NotePreviewEditor(
    (id) => {
      const note = items.get(id);
      return note ? (note.description ?? "") : undefined;
    },
    () => !workPause.isPaused() && dataFileLock() === undefined,
    warnAboutPreview
  );
  context.subscriptions.push(notePreview);
  const workPauseDocument = new WorkPauseDocument(() => workPause.get().text);
  context.subscriptions.push(workPauseDocument);
  sidebar = new SidebarProvider(
    context.extensionUri,
    items,
    types,
    categories,
    emoji,
    uiPrefs,
    workPause,
    linkTracker,
    notes,
    descriptionEditor,
    notePreview,
    workPauseDocument,
    dataFileLock,
    isDevMode
  );
  // A change stored by any caller (or an outside change picked up before a write) reaches the view.
  context.subscriptions.push(notes.onDidChange(() => sidebar?.onDataChanged()));
  registerLinkTracking(context, folder, linkTracker, () => sidebar?.refresh());

  // Agents reach the notes through MCP, on by default with no user action; `mindstream.mcp.enabled` turns it off. A failure here never stops the window from working.
  // The panel reads the controller at every copy, so the controller is created after it and looked up through `mcp`.
  const mcpPanel = new McpConnectPanel(context.extensionUri, {
    current: () =>
      mcp?.currentValues() ?? { url: "", token: "", serverName: "mindstream", role: undefined, port: 0, enabled: true, blockedConfirmed: false, budget: NO_PANEL_BUDGET },
    copyRules: async () => void (await mcp?.copyAgentRules()),
    regenerateToken: async () => void (await mcp?.regenerateToken()),
    setBudget: async (client, value) => void (await mcp?.setBudget(client, value)),
    resetBudget: async (client) => void (await mcp?.resetBudget(client)),
  });
  context.subscriptions.push(mcpPanel);
  const query = new NotesQuery({ storage, items, types, categories, workPause, links: linkTracker, files: linkFiles, priorityEnabled: notesPriorityEnabled });
  // One sweep per window frees expired list snapshots and description uploads even when no call comes; every call checks expiry itself.
  const sweep = new Sweep((err) => outputChannel.appendLine(`[mcp] sweep failed: ${err instanceof Error ? err.message : String(err)}`));
  context.subscriptions.push(
    sweep.add(() => query.lists.sweep()),
    sweep.add(() => notes.uploads.sweep()),
    sweep.start()
  );
  mcp = new McpController({
    context,
    folder,
    notes,
    query,
    view: sidebar.view,
    output: outputChannel,
    panel: mcpPanel,
  });
  context.subscriptions.push(mcp);
  mcp.start().catch((err: unknown) => outputChannel.appendLine(`[mcp] could not start: ${err instanceof Error ? err.message : String(err)}`));

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_TYPE, sidebar, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  watchDataFile(context, folder, storage, showOutsideChange);
  // Returning to the window re-reads the file, so a problem fixed elsewhere (a
  // lock released, a file restored) is picked up even without a watcher event.
  context.subscriptions.push(
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused && storage.getProblem() && storage.reloadIfExternal()) {
        storageNotifier.check();
        sidebar?.refresh();
      }
    })
  );

  // Repost state immediately when any `mindstream.*` setting changes (e.g. UI
  // direction, copy options) so the webview reflects it without reopening.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("mindstream")) {
        sidebar?.refresh();
      }
    })
  );

  // Every command except the Work Pause pair and `showSidebar` is a no-op while work is
  // paused or the data file is from a newer MindStream (the Work Pause pair checks the
  // data file lock itself). package.json hides them in the UI; this covers running them by id.
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.addNote",
      unlessWorkPaused(async () => {
        await sidebar?.openAddNote();
      })
    )
  );
  // Two ids, one action: the editor menu shows "this line" or "selected lines" depending on the selection.
  const addNoteToCode = unlessWorkPaused(async () => {
    const link = createLinkFromActiveEditor(folder);
    if (link) {
      await sidebar?.openAddNoteForLink(link);
    }
  });
  context.subscriptions.push(vscode.commands.registerCommand("mindstream.addNoteToLine", addNoteToCode));
  context.subscriptions.push(vscode.commands.registerCommand("mindstream.addNoteToLines", addNoteToCode));
  registerSelectionContext(context);
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.manageTypes",
      unlessWorkPaused(() => sidebar?.openTypes())
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.restoreDefaultTypes",
      unlessWorkPaused(() => sidebar?.restoreDefaultTypes())
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.manageCategories",
      unlessWorkPaused(() => sidebar?.openCategories())
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.exportMarkdown",
      unlessWorkPaused(() => exportMarkdown(deps, items, types, categories))
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.exportJson",
      unlessWorkPaused(() => exportJson(deps, storage, () => notes.storeWorkspaceId()))
    )
  );
  // importJson also checks the lock itself, so it stays safe when called directly.
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.importJson",
      unlessWorkPaused(() =>
        importJson(
          deps,
          storage,
          () => sidebar?.refresh(),
          () => notes.lockedNoteTitle()
        )
      )
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.weeklyReport",
      unlessWorkPaused(() => sidebar?.openWeeklyReport(buildWeeklyReport(items)))
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.exportWeeklyReport",
      unlessWorkPaused(() => exportWeeklyReport(deps, items))
    )
  );
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "mindstream.refresh",
      unlessWorkPaused(() => {
        storage.reloadIfExternal();
        storageNotifier.check();
        sidebar?.refresh();
      })
    )
  );
  context.subscriptions.push(vscode.commands.registerCommand("mindstream.workPause.pause", () => sidebar?.pauseWork()));
  context.subscriptions.push(vscode.commands.registerCommand("mindstream.workPause.resume", () => sidebar?.resumeWork()));
  context.subscriptions.push(
    vscode.commands.registerCommand("mindstream.showSidebar", async () => {
      await vscode.commands.executeCommand("workbench.view.extension.mindstream");
    })
  );
  return markdownExports;
}

/** Stops both MCP servers and removes this window's registry entry, so another window can take the fixed port at once. */
export async function deactivate(): Promise<void> {
  await mcp?.shutdown();
}

function createCommandsDeps(): CommandsDeps {
  return {
    get workspacePath(): string | undefined {
      return resolveWorkspaceFolder(vscode.workspace.workspaceFolders)?.uri.fsPath;
    },
    // On a remote window (WSL, SSH) the extension runs there, so this is the remote user's home.
    importBackupDir: path.join(os.homedir(), BACKUP_FOLDER_NAME),
    joinPath(basePath, fileName) {
      return vscode.Uri.joinPath(vscode.Uri.file(basePath), fileName);
    },
    async showSaveDialog(defaultUri, filters, title) {
      return vscode.window.showSaveDialog({
        defaultUri: defaultUri ? vscode.Uri.file(defaultUri.fsPath) : undefined,
        filters,
        title,
      });
    },
    async pickExportScope() {
      const pick = await vscode.window.showQuickPick(
        [
          { label: "Everything", description: "Every note, archived ones included", scope: "everything" as const },
          { label: "Custom…", description: "Choose the statuses, types, and categories", scope: "custom" as const },
        ],
        { title: "Export Markdown", placeHolder: "What do you want to export?" }
      );
      return pick?.scope;
    },
    async pickMany(title, choices) {
      const picked = await vscode.window.showQuickPick(
        choices.map((c) => ({ label: c.label, description: c.description, detail: c.detail, picked: c.picked, id: c.id })),
        { title, canPickMany: true, placeHolder: "Tick what to export, then press Enter" }
      );
      return picked?.map((p) => p.id);
    },
    markdownCheckEnabled() {
      return isMarkdownCheckOn(vscode.workspace.getConfiguration("mindstream").get<unknown>(MARKDOWN_CHECK_SETTING));
    },
    async disableMarkdownCheck() {
      await turnMarkdownCheckOff();
    },
    async showOpenDialog() {
      return vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Import", filters: { JSON: ["json"] } });
    },
    async showWarningMessage(message, options, ...items) {
      return vscode.window.showWarningMessage(message, options ?? {}, ...items);
    },
    async showInformationMessage(message) {
      return vscode.window.showInformationMessage(message);
    },
    async showErrorMessage(message) {
      return vscode.window.showErrorMessage(message);
    },
    async executeCommand(command) {
      return vscode.commands.executeCommand(command);
    },
  };
}
