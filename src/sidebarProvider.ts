/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { MindStreamLink, STATUS_LABEL } from "./models";
import { LinkTracker } from "./linkTracker";
import { ItemsStore } from "./itemsStore";
import { TypesRegistry } from "./typesRegistry";
import { CategoriesRegistry } from "./categoriesRegistry";
import { EmojiRegistry } from "./emojiRegistry";
import { UiPrefsRegistry } from "./uiPrefs";
import { WeeklyReportData } from "./report";
import { NoteCloseChoice, SidebarController, SidebarUi, WebviewMessage } from "./sidebarController";
import { normalizeFormCloseBehavior } from "./noteFormSettings";
import { getBodyClass } from "./util";
import { DEFAULT_PRIORITY, normalizePriorityStyle, PRIORITIES, PRIORITY_LABEL, PriorityStyle, priorityFeatures } from "./priority";
import { DescriptionEditor } from "./descriptionEditor";
import { NotePreviewEditor } from "./notePreviewEditor";
import { WorkPauseStore } from "./workPauseStore";
import { WorkPauseDocument } from "./workPauseDocument";
import { NotesService } from "./notesService";
import { MAX_LABEL, MAX_NOTE_DESCRIPTION, MAX_NOTE_TITLE } from "./noteInput";
import { MAX_WORK_PAUSE_TEXT, WORK_PAUSE_CONTEXT_KEY, isAllowedDuringWorkPause } from "./workPause";
import { resolveWorkspaceFolder } from "./workspaceFolder";
import { DATA_FILE_LOCK_CONTEXT_KEY, DataFileLockView, isAllowedDuringDataFileLock } from "./dataFileLock";
import { PendingAnswers } from "./mcp/pendingAnswers";
import { ViewFocus, ViewPort, parseFocusAnswer } from "./mcp/viewPort";

export const VIEW_TYPE = "mindstream.sidebar";

/** Upper bound for waiting on a never-opened panel before giving up on "Add note to this line". */
const VIEW_READY_TIMEOUT_MS = 5000;

/**
 * Sidebar view provider (WebviewView).
 * Renders note cards with full flexibility in the sidebar using custom HTML/CSS.
 */
export class SidebarProvider implements vscode.WebviewViewProvider, SidebarUi {
  private _view?: vscode.WebviewView;
  private _archiveVisible = false;

  private readonly controller: SidebarController;
  private readonly pendingFocus = new PendingAnswers();
  /**
   * The only way an automated caller changes what the sidebar shows. It never
   * opens the sidebar and never interrupts the user: see `ViewFocus`.
   */
  readonly view: ViewPort = new ViewFocus({
    isVisible: () => this._view?.visible === true,
    isPaused: () => this.workPause.isPaused(),
    isLocked: () => this.dataFileLock() !== undefined,
    isBusy: () => this.handlingMessages > 0,
    ask: (request) =>
      this.pendingFocus.ask((requestId) => {
        const view = this._view;
        return view ? view.webview.postMessage({ type: "focusCategory", requestId, ...request }) : false;
      }),
  });
  private resolveViewReady: (() => void) | undefined;
  private readonly viewReady = new Promise<void>((resolve) => {
    this.resolveViewReady = resolve;
  });

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly items: ItemsStore,
    private readonly types: TypesRegistry,
    private readonly categories: CategoriesRegistry,
    private readonly emoji: EmojiRegistry,
    private readonly uiPrefs: UiPrefsRegistry,
    private readonly workPause: WorkPauseStore,
    private readonly links: LinkTracker,
    private readonly notes: NotesService,
    private readonly descriptionEditor: DescriptionEditor,
    private readonly notePreview: NotePreviewEditor,
    private readonly workPauseDocument: WorkPauseDocument,
    /** The notice to show instead of the notes while the data file is from a newer MindStream, or `undefined`. */
    private readonly dataFileLock: () => DataFileLockView | undefined,
    private readonly isDevMode: boolean = false
  ) {
    this.controller = new SidebarController(items, types, categories, this.emoji, this.uiPrefs, this.workPause, this.notes, this, () => this.priorityEnabled());
    // The text follows every edit and save made in the description tab; closing
    // the tab hands the final text back and unlocks the form's field.
    this.descriptionEditor.onDidChangeText((text) => {
      void this._view?.webview.postMessage({ type: "descriptionEditorText", text });
    });
    this.descriptionEditor.onDidCloseByUser((text) => {
      void this._view?.webview.postMessage({ type: "descriptionEditorClosed", text });
    });
    // The cards mark the notes that are open in a preview tab, and follow it as tabs open and close.
    this.notePreview.onDidChangeOpen((ids) => {
      void this._view?.webview.postMessage({ type: "notePreviewsOpen", ids });
    });
    // The bar follows the open agent uploads, with no call: opened, saved, canceled, expired (file `13` K3, K13).
    this.notes.uploads.onDidChange(() => this.postState());
    // The open form of that note shows its waiting notice (file `13` K5). A hidden page keeps its context, so it gets it too.
    this.notes.onDidRefuseAgentWrite(({ noteId, client }) => {
      void this._view?.webview.postMessage({ type: "agentWriteRefused", noteId, clientName: client });
    });
  }

  resolveWebviewView(webviewView: vscode.WebviewView, _context: vscode.WebviewViewResolveContext, _token: vscode.CancellationToken): void {
    this._view = webviewView;
    // A new page has no note form, so a description tab left from the old one has nothing to belong to,
    // and no form has unsaved changes (file `13` K12).
    void this.descriptionEditor.close();
    this.notes.clearEditorState();
    webviewView.onDidDispose(() => {
      // The form went with the view (file `13` K12).
      this.notes.clearEditorState();
    });
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "media")],
    };
    webviewView.webview.html = this.getHtml(webviewView.webview);
    webviewView.webview.onDidReceiveMessage((msg: WebviewMessage) => this.handleMessage(msg));
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.refresh();
      }
    });
    this.updateBadge();
    this.postState();
    this.resolveViewReady?.();
  }

  refresh(): void {
    this.syncWorkPauseContext();
    this.syncDataFileLockContext();
    // Every change to the data ends in a refresh, so open note previews follow it from here.
    this.notePreview.notesChanged();
    this.updateBadge();
    this.postState();
  }

  /**
   * Publishes the data file lock as a VS Code context key: the `when` clauses
   * in package.json hide every button, menu item, and keybinding that uses the
   * notes while the data file is from a newer MindStream.
   */
  private syncDataFileLockContext(): void {
    const locked = this.dataFileLock() !== undefined;
    void vscode.commands.executeCommand("setContext", DATA_FILE_LOCK_CONTEXT_KEY, locked);
    if (locked) {
      // The notice replaces the note form, so its description tab must go too, and the notes' previews with it.
      void this.descriptionEditor.close();
      void this.notePreview.closeAll();
    }
  }

  /**
   * Publishes the Work Pause lock as a VS Code context key, which the
   * `when` clauses in package.json use to hide the title-bar buttons and the
   * More items. Runs on every refresh, so changes made outside this window
   * (a file edit, git) are picked up too.
   */
  private syncWorkPauseContext(): void {
    const paused = this.workPause.isPaused();
    void vscode.commands.executeCommand("setContext", WORK_PAUSE_CONTEXT_KEY, paused);
    if (paused) {
      // The lock hides the note form, so its description tab must go too, and the notes' previews with it;
      // the form's unsaved changes no longer hold agent writes back (file `13` K12).
      this.notes.clearEditorState();
      void this.descriptionEditor.close();
      void this.notePreview.closeAll();
    }
  }

  /**
   * "Pause work and show note" in the More menu. It always opens the note's
   * editor first, so a note left from an earlier break is never locked in
   * unread: the editor shows it with a choice to start a new one, and the lock
   * only turns on when the user saves. The note travels with the request, so
   * a page that was just created never opens the editor without it.
   */
  async pauseWork(): Promise<void> {
    if (this.workPause.isPaused() || this.dataFileLock() || !(await this.revealView())) {
      return;
    }
    void this._view?.webview.postMessage({ type: "openWorkPauseEditor", note: this.workPause.get() });
  }

  /** "✓ Work paused - click to resume" in the More menu; the note card's "Resume work" does the same. */
  resumeWork(): void {
    if (this.dataFileLock()) {
      return;
    }
    this.reportFailure(() => this.workPause.resume());
    this.refresh();
  }

  /** Runs a user action and shows why it failed (a refused save changes nothing). */
  private reportFailure(action: () => void): void {
    try {
      action();
    } catch (err) {
      void vscode.window.showErrorMessage(`MindStream: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Shows the MindStream sidebar (creating its view on first use). Returns false when it never appeared. */
  private async revealView(): Promise<boolean> {
    await vscode.commands.executeCommand("workbench.view.extension.mindstream");
    if (!this._view) {
      // The panel was never opened: wait (bounded) for it to be created.
      await Promise.race([this.viewReady, new Promise<void>((resolve) => setTimeout(resolve, VIEW_READY_TIMEOUT_MS))]);
    }
    return !!this._view;
  }

  /**
   * Shows the sidebar and asks the note editor to open a new note. The webview
   * decides whether it may replace a form that is already open (it asks about
   * unsaved changes first), so nothing typed is lost.
   */
  async openAddNote(): Promise<void> {
    if (!(await this.revealView())) {
      return;
    }
    this.controller.offerLink(undefined);
    void this._view?.webview.postMessage({ type: "openAddNote" });
  }

  /**
   * Opens the note editor for a note that will be linked to a code location.
   * The link stays in the host; the webview only receives what it must display.
   */
  async openAddNoteForLink(link: MindStreamLink): Promise<void> {
    if (!(await this.revealView())) {
      return;
    }
    this.controller.offerLink(link);
    void this._view?.webview.postMessage({ type: "openAddNote", link });
  }

  /** Tells the webview to open the categories management modal. */
  openCategories(): void {
    this._view?.webview.postMessage({ type: "openCategories" });
  }

  /** Tells the webview to open the types management modal. */
  openTypes(): void {
    this._view?.webview.postMessage({ type: "openTypes" });
  }

  /** Adds back the missing default types (the same action as the Manage Types button). */
  async restoreDefaultTypes(): Promise<void> {
    await this.handleMessage({ type: "restoreDefaultTypes" });
  }

  /** Tells the webview to open the weekly report modal. */
  openWeeklyReport(report: WeeklyReportData): void {
    this._view?.webview.postMessage({ type: "openWeeklyReport", report });
  }

  private updateBadge(): void {
    if (!this._view) {
      return;
    }
    if (this.dataFileLock()) {
      this._view.badge = undefined;
      return;
    }
    const inProgress = this.items.list().filter((it) => it.status === "in-progress").length;
    this._view.badge = inProgress > 0 ? { value: inProgress, tooltip: `${inProgress} in progress` } : undefined;
  }

  /**
   * A change was stored through `NotesService` (by any caller). While a
   * webview message is being handled the view is refreshed once at its end,
   * so a second render (which would cut the card animations short) is skipped.
   */
  onDataChanged(): void {
    if (this.handlingMessages === 0) {
      this.refresh();
    }
  }

  /** Webview messages being handled right now (a dialog may keep one open). */
  private handlingMessages = 0;

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    this.handlingMessages += 1;
    try {
      await this.handleMessageNow(msg);
    } finally {
      this.handlingMessages -= 1;
    }
  }

  private async handleMessageNow(msg: WebviewMessage): Promise<void> {
    try {
      // The page's answer to a request of an automated caller: it changes nothing, so no lock applies to it.
      if (msg.type === "focusCategoryResult") {
        this.pendingFocus.answer(msg.requestId, parseFocusAnswer(msg));
        return;
      }
      // A data file from a newer MindStream: the page shows only the notice, and nothing it might still send is run.
      if (this.dataFileLock() && !isAllowedDuringDataFileLock(msg.type)) {
        this.controller.refuseNoteSave(msg);
        return;
      }
      // The lock is enforced here as well as in the controller, because the
      // messages handled below never reach the controller.
      if (this.workPause.isPaused() && !isAllowedDuringWorkPause(msg.type)) {
        this.controller.refuseNoteSave(msg);
        return;
      }
      if (msg.type === "refresh") {
        // Only a page that has just loaded asks for its state, and a reloaded page has no note form (file `13` K12).
        this.notes.clearEditorState();
        this.postState();
        return;
      }
      if (msg.type === "toggleArchiveView") {
        this._archiveVisible = !this._archiveVisible;
        this.refresh();
        return;
      }
      if (msg.type === "copyToClipboard") {
        if (typeof msg.text === "string" && msg.text.length > 0) {
          await vscode.env.clipboard.writeText(msg.text);
        }
        return;
      }
      if (msg.type === "openLink") {
        if (msg.id) {
          await this.openLinkedLocation(msg.id);
        }
        return;
      }
      await this.controller.handleMessage(msg);
      // A form's report changes nothing the page draws.
      if (msg.type !== "noteEditorState") {
        this.refresh();
      }
    } catch (err) {
      // A refused save restored the data, so the view is brought back in line too.
      this.refresh();
      void vscode.window.showErrorMessage(`MindStream: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Re-finds the linked code, then opens the file at its line (or explains why it cannot). */
  private async openLinkedLocation(id: string): Promise<void> {
    const resolved = await this.links.resolveItem(id);
    if (!resolved) {
      return;
    }
    this.refresh();
    const { link, outcome } = resolved;
    const root = resolveWorkspaceFolder(vscode.workspace.workspaceFolders)?.uri;
    if (outcome === "missing" || !root) {
      void vscode.window.showWarningMessage(`MindStream: "${link.filePath}" could not be found or read at this path. The note is kept.`);
      return;
    }
    const uri = vscode.Uri.joinPath(root, ...link.filePath.split("/"));
    const line = Math.max(0, link.lineStart - 1);
    const lineEnd = Math.max(line, (link.lineEnd ?? link.lineStart) - 1);
    const editor = await vscode.window.showTextDocument(uri, {
      selection: new vscode.Range(line, 0, lineEnd, Number.MAX_SAFE_INTEGER),
    });
    editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    if (outcome === "changed") {
      void vscode.window.showWarningMessage("MindStream: the linked code changed, so the line shown may no longer match the note.");
    }
  }

  async confirmDeleteNote(title: string): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(`Delete note "${title}" permanently?`, { modal: true }, "Delete");
    return pick === "Delete";
  }

  async confirmDeleteCategory(label: string, count: number): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(`Delete category "${label}"? ${count} note(s) in it will be permanently deleted too.`, { modal: true }, "Delete");
    return pick === "Delete";
  }

  async confirmDeleteType(label: string): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(`Delete type "${label}"?`, { modal: true }, "Delete");
    return pick === "Delete";
  }

  async confirmRestoreEmojiPalette(): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(
      "Restore the original emoji list? This resets the current list and any emoji you added will be lost.",
      { modal: true },
      "Restore"
    );
    return pick === "Restore";
  }

  async pickType(types: { id: string; label: string; icon?: string }[]): Promise<string | undefined> {
    const items: (vscode.QuickPickItem & { typeId: string })[] = types.map((t) => ({
      label: t.label,
      iconPath: new vscode.ThemeIcon(t.icon || "tag"),
      typeId: t.id,
    }));
    const pick = await vscode.window.showQuickPick(items, {
      title: "Set Default Type",
      placeHolder: "Choose the type to pre-select for notes in this category",
    });
    return pick?.typeId;
  }

  async confirmDiscardWorkPauseDraft(): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage("Discard your unsaved changes to the note?", { modal: true }, "Discard");
    return pick === "Discard";
  }

  answerWorkPauseDiscard(discard: boolean): void {
    void this._view?.webview.postMessage({ type: "workPauseDiscardAnswer", discard });
  }

  answerWorkPauseSave(ok: boolean): void {
    void this._view?.webview.postMessage({ type: "workPauseSaveResult", ok });
  }

  async copyWorkPauseNote(text: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage("MindStream: Work Pause note copied.", 3000);
  }

  async openWorkPauseNoteInEditor(text: string): Promise<void> {
    await this.workPauseDocument.open(text);
  }

  async confirmDeleteWorkPauseNote(): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(
      "Delete the Work Pause note and resume work?",
      { modal: true, detail: "The note is deleted permanently. To keep it at hand while you work, open it in the editor or copy it first." },
      "Delete and Resume"
    );
    return pick === "Delete and Resume";
  }

  async confirmCloseNoteForm(): Promise<NoteCloseChoice> {
    const pick = await vscode.window.showWarningMessage("Save your changes to the note?", { modal: true }, "Save", "Discard");
    return pick === "Save" ? "save" : pick === "Discard" ? "discard" : "cancel";
  }

  answerCloseNoteForm(choice: NoteCloseChoice): void {
    void this._view?.webview.postMessage({ type: "noteCloseAnswer", choice });
  }

  answerNoteSave(saveId: number | undefined, ok: boolean, itemId?: string): void {
    void this._view?.webview.postMessage({ type: "noteSaveResult", saveId, ok, itemId });
  }

  async openDescriptionEditor(title: string, text: string, preview: boolean): Promise<void> {
    await this.descriptionEditor.open(title, text, preview);
    // The answer carries the draft's text: a tab that was already open may hold newer text than the form.
    void this._view?.webview.postMessage({ type: "descriptionEditorOpened", text: this.descriptionEditor.text() ?? text });
  }

  async closeDescriptionEditor(): Promise<void> {
    await this.descriptionEditor.close();
  }

  async openNotePreview(id: string, title: string): Promise<void> {
    await this.notePreview.open(id, title);
  }

  showInfo(message: string): void {
    void vscode.window.showInformationMessage(message);
  }

  private postState(): void {
    // A hidden panel is not rendered; it receives the latest state once it is shown again.
    if (!this._view || !this._view.visible) {
      return;
    }
    const dataFileLock = this.dataFileLock();
    if (dataFileLock) {
      // The data file is from a newer MindStream: the page shows only the notice, so nothing else is sent to draw.
      void this._view.webview.postMessage({ type: "state", dataFileLock });
      return;
    }
    const workPauseNote = this.workPause.get();
    if (workPauseNote.paused) {
      // Locked: the page shows only the note, so nothing else is sent to draw.
      void this._view.webview.postMessage({ type: "state", workPause: workPauseNote });
      return;
    }
    void this._view.webview.postMessage({
      type: "state",
      workPause: workPauseNote,
      items: this.items.list(this._archiveVisible),
      types: this.types.list().map((t) => ({ ...t, count: this.types.countItems(t.id) })),
      categories: this.categories.list().map((c) => ({ ...c, count: this.categories.countItems(c.id) })),
      statusLabels: STATUS_LABEL,
      includeArchived: this._archiveVisible,
      direction: this.getDirection(),
      emojiPalette: this.emoji.palette(),
      emojiRecents: this.emoji.recents(),
      descriptionHeight: this.uiPrefs.descriptionHeight(),
      copyIncludeNoteInfo: this.getCopyIncludeNoteInfo(),
      noteFormCloseBehavior: this.getFormCloseBehavior(),
      notePreviewIds: this.notePreview.openIds(),
      agentJobs: this.notes.agentJobs(),
      priority: {
        ...priorityFeatures(this.getPriorityStyle()),
        levels: PRIORITIES,
        labels: PRIORITY_LABEL,
        defaultValue: DEFAULT_PRIORITY,
      },
    });
  }

  /** True unless the priority system is turned off in the settings. */
  priorityEnabled(): boolean {
    return this.getPriorityStyle() !== "off";
  }

  /** Reads the priority style setting (an unknown value falls back to the default). */
  private getPriorityStyle(): PriorityStyle {
    return normalizePriorityStyle(vscode.workspace.getConfiguration("mindstream").get<string>("priority.style"));
  }

  /** Reads what closing the note form with changes does (an unknown value asks first). */
  private getFormCloseBehavior(): string {
    return normalizeFormCloseBehavior(vscode.workspace.getConfiguration("mindstream").get<string>("noteForm.onCloseWithChanges"));
  }

  /** Reads the UI direction setting (defaults to 'ltr'). */
  private getDirection(): string {
    const configured = vscode.workspace.getConfiguration("mindstream").get<string>("ui.direction");
    return configured === "rtl" ? "rtl" : "ltr";
  }

  /** Reads the copy-content setting (defaults to including the note info section). */
  private getCopyIncludeNoteInfo(): boolean {
    return vscode.workspace.getConfiguration("mindstream").get<boolean>("copy.includeNoteInfo", true);
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "sidebar.js"));
    const iconClassUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "iconClass.js"));
    const defaultTypeUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "defaultType.js"));
    const linkPathUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "linkPath.js"));
    const emojiUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "emoji.js"));
    const tooltipUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "tooltip.js"));
    const codiconNamesUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "codicon-names.js"));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "sidebar.css"));
    const codiconCssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "codicon.css"));
    const dropdownMenuUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "dropdown-menu.js"));
    const dropdownMenuCssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "dropdown-menu.css"));
    const viewOptionsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "viewOptions.js"));
    const workPauseUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "workPause.js"));
    const taskListUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "taskList.js"));
    const noteFormUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "noteForm.js"));
    const dateFormatUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "dateFormat.js"));
    const fieldLimitUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "fieldLimit.js"));
    const nonce = getNonce();
    return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${codiconCssUri}" rel="stylesheet">
  <link href="${dropdownMenuCssUri}" rel="stylesheet">
  <link href="${styleUri}?v=${Date.now()}" rel="stylesheet">
  <title>MindStream</title>
</head>
<body class="${getBodyClass(this.isDevMode)}">
  <div id="toolbar" class="toolbar">
    <div id="category-filter-container"></div>
    <div id="type-filter-container"></div>
    <button id="view-options-btn" class="cs-btn cs-btn-toolbar view-options-btn" type="button" data-tooltip="View options">
      <span id="view-options-icon" class="codicon codicon-list-filter" aria-hidden="true"></span>
      <span id="view-options-label" class="cs-btn-label">View</span>
      <span class="codicon codicon-chevron-down view-options-chevron" aria-hidden="true"></span>
    </button>
    <button id="btn-archive-toggle" class="btn btn-ghost" data-tooltip="Show/hide archive">Archive</button>
  </div>
  <div id="empty" class="empty" hidden></div>
  <div id="list" class="list"></div>
  <div id="agent-jobs" class="agent-jobs" role="status" aria-live="polite" hidden></div>
  <div id="modal" class="modal" hidden>
    <div class="modal-card">
      <div class="modal-header">
        <span id="modal-title">New note</span>
        <button id="modal-close" class="icon-btn close-x-btn" data-tooltip="Close">✕</button>
      </div>
      <div id="f-link-field" class="field" hidden>
        <span>Linked to code</span>
        <div id="f-link" class="link-readonly"></div>
      </div>
      <div id="f-changed-notice" class="form-notice" role="status" hidden></div>
      <div id="f-agent-lock" class="form-notice agent-notice" role="status" hidden></div>
      <div id="f-agent-wait" class="form-notice agent-notice agent-wait" role="status" aria-live="polite" hidden>
        <span class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true"></span>
        <span class="agent-wait-body">
          <span>The AI agent is requesting to edit this note, but it is waiting for you to save your changes. Please save the note.</span>
          <span class="agent-wait-meta"><bdi id="f-agent-wait-client" class="agent-wait-client"></bdi><span id="f-agent-wait-countdown" class="agent-wait-countdown"></span></span>
        </span>
      </div>
      <div class="field">
        <div class="field-label-row">
          <label for="f-title">Title</label>
          <span id="f-title-limit" class="field-limit" role="status" aria-live="polite" hidden></span>
        </div>
        <input id="f-title" type="text" data-max-length="${MAX_NOTE_TITLE}" aria-describedby="f-title-limit" placeholder="Write the idea/task briefly">
      </div>
      <div class="field"><span>Type</span><div id="f-type-container"></div></div>
      <div class="field"><span>Category</span><div id="f-category-container"></div></div>
      <div id="f-priority-field" class="field" hidden>
        <span id="f-priority-label">Priority</span>
        <div id="f-priority" class="pc" role="radiogroup" aria-labelledby="f-priority-label">
          <div class="pc-indicator" aria-hidden="true"></div>
        </div>
        <div id="f-priority-hint" class="pc-hint" hidden>No priority assigned - Select one.</div>
      </div>
      <div id="f-desc-field" class="field">
        <div class="field-label-row">
          <label for="f-desc">Description (optional)</label>
          <div class="field-label-actions">
            <span id="f-desc-limit" class="field-limit" role="status" aria-live="polite" hidden></span>
            <span id="f-desc-external-hint" class="desc-external-hint" hidden data-tooltip="Editing in the editor tab. Save there to update this note form." data-tooltip-footer="Click the icon to reveal the open tab.">Editor tab...</span>
            <button id="f-desc-external" class="icon-btn" type="button" aria-label="Edit description in an editor tab" aria-pressed="false" data-tooltip="Edit in an editor tab" data-tooltip-footer="Ctrl+Click: open in the Markdown preview">
              <span class="codicon codicon-go-to-file" aria-hidden="true"></span>
            </button>
          </div>
        </div>
        <textarea id="f-desc" rows="3" data-max-length="${MAX_NOTE_DESCRIPTION}" aria-describedby="f-desc-limit" placeholder="Extra details..."></textarea>
      </div>
      <div class="field">
        <div class="field-label-row">
          <span class="field-label-group">
            <span id="f-tasks-label">Tasks (optional)</span>
            <button id="f-tasks-info" class="icon-btn" type="button" hidden aria-label="Task shortcuts" data-tooltip-header="Task shortcuts" data-tooltip="Ctrl+Up / Ctrl+Down — Focus previous / next task<br>Enter — Add a task below<br>Backspace (empty) — Remove the task<br>Alt+Up / Alt+Down — Reorder the task<br>Ctrl+Shift+/ — Open the emoji picker<br>Ctrl+/ — Insert the last emoji" data-tooltip-footer="macOS: ⌘ instead of Ctrl, ⌥ instead of Alt">
              <span class="codicon codicon-info" aria-hidden="true"></span>
            </button>
          </span>
          <div class="field-label-actions">
            <button id="f-tasks-focus" class="icon-btn" type="button" aria-pressed="false" data-tooltip="Focus on tasks" hidden>
              <span class="codicon codicon-screen-full" aria-hidden="true"></span>
            </button>
            <button id="f-task-add" class="link-btn" type="button">+ Add task</button>
          </div>
        </div>
        <ol id="f-tasks" class="task-list task-list-edit" aria-labelledby="f-tasks-label"></ol>
      </div>
      <div class="modal-actions">
        <button id="emoji-hint" class="emoji-hint" type="button">💡 Ctrl+Shift+/ inserts an emoji</button>
        <div class="modal-buttons">
          <button id="modal-cancel" class="btn btn-ghost">Cancel</button>
          <button id="modal-save" class="btn btn-primary">Save</button>
        </div>
      </div>
    </div>
  </div>
  <div id="view-modal" class="modal" hidden>
    <div class="modal-card viewer-card">
      <div class="modal-header viewer-header">
        <div class="viewer-options-wrap" id="viewer-options-wrap">
          <button id="viewer-option-btn" class="icon-btn viewer-option-btn" data-tooltip="More options" aria-haspopup="menu" aria-expanded="false">
            <span class="codicon codicon-ellipsis"></span>
          </button>
        </div>
        <span id="view-title" class="viewer-title"></span>
        <button id="view-close" class="icon-btn close-x-btn" data-tooltip="Close">✕</button>
      </div>      
      <div id="view-desc" class="viewer-desc">
        <div id="view-desc-scroll" class="viewer-desc-scroll">
          <div id="view-desc-content" class="viewer-desc-content"></div>
        </div>
      </div>
      <div id="view-tasks" class="viewer-tasks" hidden>
        <div id="view-tasks-progress"></div>
        <ol id="view-tasks-list" class="task-list task-list-view" aria-label="Tasks"></ol>
      </div>
      <div id="view-link" class="viewer-link" hidden></div>
      <div id="view-timestamps" class="viewer-timestamps"></div>
      <p id="view-archived-hint" class="viewer-archived-hint" hidden>
        <span class="codicon codicon-archive" aria-hidden="true"></span>
        <span>To edit this note, unarchive it first.</span>
      </p>
      <div class="modal-actions">
        <div class="viewer-meta">
          <span id="view-type" class="card-type"></span>
          <span id="view-category" class="viewer-category"></span>
          <span id="view-status" class="status"></span>
        </div>
        <button id="view-edit" class="btn btn-primary">Edit</button>
        <button id="view-close-btn" class="btn btn-ghost">Close</button>
      </div>
    </div>
  </div>
  <div id="categories-modal" class="modal" hidden>
    <div class="modal-card">
      <div class="modal-header">
        <div class="modal-title-group">
          <span class="modal-title">Manage Categories</span>
          <span class="modal-subtitle">Create, rename, and delete your note categories</span>
        </div>
        <button id="categories-close" class="icon-btn close-x-btn" data-tooltip="Close">✕</button>
      </div>
      <div id="categories-list" class="categories-list"></div>
      <div class="mgmt-form">
        <input id="f-category-name" type="text" maxlength="${MAX_LABEL}" placeholder="New category name" autocomplete="off">
        <button id="btn-add-category" class="btn btn-primary">Add</button>
      </div>
    </div>
  </div>
  <div id="types-modal" class="modal" hidden>
    <div class="modal-card types-card">
      <div class="modal-header">
        <div class="modal-title-group">
          <span class="modal-title">Manage Types</span>
          <span class="modal-subtitle">Create, rename, and delete your note types</span>
        </div>
        <div class="modal-header-actions">
          <button id="btn-restore-types" class="icon-btn" type="button" data-tooltip="Restore default types" data-tooltip-footer="Adds back any default type that is missing. Your existing types stay as they are." aria-label="Restore default types">
            <span class="codicon codicon-history"></span>
          </button>
          <button id="types-close" class="icon-btn close-x-btn" data-tooltip="Close">✕</button>
        </div>
      </div>
      <div id="types-list" class="types-list"></div>
      <div class="mgmt-form">
        <button id="btn-type-icon" class="icon-btn type-icon-btn choose-icon" data-tooltip="Choose icon">
          <span id="btn-type-icon-glyph" class="codicon codicon-tag"></span>
        </button>
        <input id="f-type-name" type="text" maxlength="${MAX_LABEL}" placeholder="New type name" autocomplete="off">
        <button id="btn-add-type" class="btn btn-primary">Add</button>
      </div>
      <div id="icons-modal" class="icons-modal" hidden>
        <div id="icons-grid" class="icons-grid"></div>
        <input id="f-icon-filter" class="icon-filter-input" type="text" placeholder="Filter icons..." autocomplete="off">
      </div>
    </div>
  </div>
  <div id="report-modal" class="modal" hidden>
    <div class="modal-card report-card">
      <div class="modal-header">
        <div class="modal-title-group">
          <span id="report-title" class="modal-title">Weekly Report</span>
          <span class="modal-subtitle">Your activity for this week</span>
        </div>
        <button id="report-close" class="icon-btn close-x-btn" data-tooltip="Close">✕</button>
      </div>
      <div id="report-summary" class="report-summary"></div>
      <div id="report-body" class="report-body"></div>
    </div>
  </div>
  <div id="emoji-picker" class="emoji-picker" hidden>
    <div id="emoji-recents-row" class="emoji-recents-row" hidden>
      <div class="emoji-section-label">Recent</div>
      <div id="emoji-recents-grid" class="emoji-recents-grid"></div>
    </div>
    <div id="emoji-symbols-row" class="emoji-symbols-row">
      <div class="emoji-section-label">Symbols</div>
      <div id="emoji-symbols-grid" class="emoji-symbols-grid"></div>
    </div>
    <div id="emoji-grid" class="emoji-grid"></div>
    <div class="emoji-picker-footer">
      <button id="emoji-edit-btn" class="btn btn-ghost" type="button">Edit list</button>
    </div>
  </div>
  <div id="emoji-edit-modal" class="modal" hidden>
    <div class="modal-card">
      <div class="modal-header">
        <div class="modal-title-group">
          <span class="modal-title">Edit Emoji List</span>
          <span class="modal-subtitle">Emoji are stored as a plain sequence and split automatically</span>
        </div>
        <button id="emoji-edit-close" class="icon-btn close-x-btn" data-tooltip="Close">✕</button>
      </div>
      <div class="field">
        <div class="field-label-row">
          <label for="f-emoji-list">Emoji</label>
          <button id="emoji-restore-btn" class="link-btn" type="button">Restore original emoji list</button>
        </div>
        <textarea id="f-emoji-list" rows="4" placeholder="Paste or type emoji one after another..."></textarea>
      </div>
      <div id="emoji-edit-preview" class="emoji-edit-preview"></div>
      <div class="modal-actions">
        <span id="emoji-notice" class="emoji-notice" hidden></span>
        <button id="emoji-edit-cancel" class="btn btn-ghost">Cancel</button>
        <button id="emoji-edit-save" class="btn btn-primary">Save</button>
      </div>
    </div>
  </div>
  <div id="work-pause" class="work-pause" role="dialog" aria-modal="true" aria-labelledby="work-pause-title" hidden>
    <svg class="work-pause-defs" width="0" height="0" focusable="false" aria-hidden="true">
      <defs>
        <clipPath id="work-pause-sheet-shape" clipPathUnits="objectBoundingBox">
          <path d="M0,0 Q0.5,0.02 1,0 Q0.98,0.5 1,1 Q0.5,0.98 0,1 Q0.02,0.5 0,0 Z" />
        </clipPath>
      </defs>
    </svg>
    <section id="work-pause-card" class="work-pause-card">
      <span class="work-pause-shadow" aria-hidden="true"></span>
      <span class="work-pause-tape" aria-hidden="true"></span>
      <div class="work-pause-sheet">
        <header class="work-pause-header">
          <span class="work-pause-badge" aria-hidden="true"><span class="codicon codicon-pinned"></span></span>
          <div class="work-pause-heading">
            <h2 id="work-pause-title" class="work-pause-title">Pick up where you left off</h2>
            <p class="work-pause-subtitle">A note to your future self</p>
          </div>
          <div id="work-pause-tools" class="work-pause-tools">
            <button id="work-pause-copy" class="work-pause-edit" type="button" aria-label="Copy note" data-tooltip="Copy note">
              <span class="codicon codicon-copy" aria-hidden="true"></span>
            </button>
            <button id="work-pause-open" class="work-pause-edit" type="button" aria-label="Open in editor" data-tooltip="Open in editor" data-tooltip-footer="A read-only copy that stays open after you resume. Opening it again refreshes the same tab.">
              <span class="codicon codicon-go-to-file" aria-hidden="true"></span>
            </button>
            <button id="work-pause-edit" class="work-pause-edit" type="button" aria-label="Edit note" data-tooltip="Edit note">
              <span class="codicon codicon-edit" aria-hidden="true"></span>
            </button>
          </div>
          <div id="work-pause-edit-tools" class="work-pause-tools" hidden>
            <button id="work-pause-preview-toggle" class="work-pause-edit" type="button" aria-label="Preview formatting" aria-pressed="false" data-tooltip="Preview formatting">
              <span class="codicon codicon-eye" aria-hidden="true"></span>
            </button>
            <button id="work-pause-example-open" class="work-pause-edit" type="button" aria-label="Formatting example" data-tooltip="Formatting example">
              <span class="codicon codicon-lightbulb" aria-hidden="true"></span>
            </button>
          </div>
        </header>
        <div class="work-pause-body">
          <div id="work-pause-earlier" class="work-pause-earlier" role="status" hidden>
            <p id="work-pause-earlier-text" class="work-pause-earlier-text"></p>
            <div class="work-pause-earlier-actions">
              <button id="work-pause-fresh" class="btn btn-primary" type="button">Start a new note</button>
              <button id="work-pause-keep" class="btn btn-ghost" type="button">Keep it</button>
            </div>
          </div>
          <div id="work-pause-view" class="work-pause-text" tabindex="0"></div>
          <div id="work-pause-preview" class="work-pause-text work-pause-preview" tabindex="0" role="region" aria-label="Preview" hidden></div>
          <textarea id="work-pause-input" class="work-pause-input" hidden aria-label="Note text" aria-describedby="work-pause-hint work-pause-limit" data-max-length="${MAX_WORK_PAUSE_TEXT}" placeholder="Where did you stop?&#10;What is half-done?&#10;What is the next step?&#10;Anything not to forget?"></textarea>
          <p id="work-pause-limit" class="field-limit work-pause-limit" role="status" aria-live="polite" hidden></p>
          <p id="work-pause-hint" class="work-pause-hint" hidden></p>
        </div>
        <footer class="work-pause-footer">
          <span id="work-pause-updated" class="work-pause-updated"></span>
          <div id="work-pause-view-actions" class="work-pause-actions" hidden>
            <button id="work-pause-delete" class="btn btn-ghost work-pause-delete" type="button">Delete &amp; resume</button>
            <button id="work-pause-resume" class="btn btn-primary" type="button">Resume work</button>
          </div>
          <div id="work-pause-actions" class="work-pause-actions" hidden>
            <button id="work-pause-cancel" class="btn btn-ghost" type="button">Cancel</button>
            <button id="work-pause-save" class="btn btn-primary" type="button">Save</button>
          </div>
        </footer>
      </div>
    </section>
  </div>
  <section id="data-file-lock" class="data-file-lock" role="alert" aria-labelledby="data-file-lock-title" hidden>
    <span class="codicon codicon-warning data-file-lock-icon" aria-hidden="true"></span>
    <h2 id="data-file-lock-title" class="data-file-lock-title"></h2>
    <div id="data-file-lock-reason" class="data-file-lock-text"></div>
    <ul id="data-file-lock-options" class="data-file-lock-options"></ul>
    <a id="data-file-lock-help" class="data-file-lock-help"></a>
  </section>
  <div id="work-pause-example" class="work-pause-example" role="dialog" aria-modal="true" aria-labelledby="work-pause-example-title" hidden>
    <header class="work-pause-example-header">
      <span class="work-pause-badge" aria-hidden="true"><span class="codicon codicon-lightbulb"></span></span>
      <div class="work-pause-heading">
        <h2 id="work-pause-example-title" class="work-pause-title">Formatting example</h2>
        <p class="work-pause-subtitle">How a well-written note looks</p>
      </div>
      <div class="work-pause-tools">
        <button id="work-pause-example-source" class="work-pause-edit" type="button" aria-label="Show source" aria-pressed="false" data-tooltip="Show source">
          <span class="codicon codicon-code" aria-hidden="true"></span>
        </button>
        <button id="work-pause-example-close" class="work-pause-edit" type="button" aria-label="Close" data-tooltip="Close" data-tooltip-footer="Back to the editor (Esc)">
          <span class="codicon codicon-close" aria-hidden="true"></span>
        </button>
      </div>
    </header>
    <div class="work-pause-example-body">
      <div id="work-pause-example-view" class="work-pause-text work-pause-example-sheet" tabindex="0" dir="ltr"></div>
      <pre id="work-pause-example-raw" class="work-pause-example-sheet work-pause-example-raw" tabindex="0" dir="ltr" hidden></pre>
      <ul class="work-pause-example-legend">
        <li><code class="work-pause-code"># </code> at the start of a line: a heading</li>
        <li><code class="work-pause-code">- [ ]</code> or <code class="work-pause-code">- [x]</code>: an open or a completed task (<code class="work-pause-code">*</code> works too)</li>
        <li><code class="work-pause-code">\`text\`</code>: inline code</li>
        <li><code class="work-pause-code">---</code> alone on a line: a divider</li>
      </ul>
    </div>
  </div>
  <script nonce="${nonce}" src="${codiconNamesUri}"></script>
  <script nonce="${nonce}" src="${iconClassUri}"></script>
  <script nonce="${nonce}" src="${defaultTypeUri}"></script>
  <script nonce="${nonce}" src="${linkPathUri}"></script>
  <script nonce="${nonce}" src="${emojiUri}"></script>
  <script nonce="${nonce}" src="${tooltipUri}"></script>
  <script nonce="${nonce}" src="${dropdownMenuUri}"></script>
  <script nonce="${nonce}" src="${viewOptionsUri}"></script>
  <script nonce="${nonce}" src="${workPauseUri}"></script>
  <script nonce="${nonce}" src="${taskListUri}"></script>
  <script nonce="${nonce}" src="${noteFormUri}"></script>
  <script nonce="${nonce}" src="${dateFormatUri}"></script>
  <script nonce="${nonce}" src="${fieldLimitUri}"></script>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
