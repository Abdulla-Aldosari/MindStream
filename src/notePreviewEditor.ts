/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { MARKDOWN_PREVIEW_VIEW_TYPE } from "./descriptionDraft";
import { activateTab, tabUri } from "./descriptionEditor";
import { NOTE_PREVIEW_SCHEME, NotePreviewFiles, notePreviewId, notePreviewPath, openPreviewIds } from "./notePreview";

/**
 * Shows a stored note's description in VS Code's Markdown preview (Ctrl+Click
 * on a card's View button, or "Open in Markdown preview" in the note viewer).
 *
 * The preview is backed by a read-only virtual file (scheme
 * `mindstream-preview`), so its "Reopen as source file" button opens a
 * read-only text editor: nothing can be typed or saved, and nothing is ever
 * written. The file follows the data: a change to the note, from any caller,
 * reaches an open preview. While the notes are hidden (work paused, or a data
 * file from a newer MindStream) the files cannot be read and their tabs close.
 */
export class NotePreviewEditor implements vscode.FileSystemProvider, vscode.Disposable {
  private readonly files: NotePreviewFiles;
  private readonly fileChanges = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  private readonly openChanges = new vscode.EventEmitter<string[]>();
  private readonly subscriptions: vscode.Disposable[];
  private lastOpenKey = "";

  readonly onDidChangeFile = this.fileChanges.event;
  /** Fires with the ids of the notes shown in a preview tab whenever that set changes. */
  readonly onDidChangeOpen = this.openChanges.event;

  /**
   * `description` returns a note's stored description ("" when it has none), or
   * `undefined` when the note does not exist. `available` is false while the
   * notes are hidden.
   */
  constructor(
    private readonly description: (id: string) => string | undefined,
    private readonly available: () => boolean,
    /** Called with the description when a preview tab has just been opened for a note (not when its open tab is shown again). */
    private readonly onOpened: (text: string) => void = () => undefined
  ) {
    this.files = new NotePreviewFiles(this.description);
    this.subscriptions = [
      vscode.workspace.registerFileSystemProvider(NOTE_PREVIEW_SCHEME, this, { isCaseSensitive: true, isReadonly: true }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.checkOpen()),
      this.fileChanges,
      this.openChanges,
    ];
    // Tabs restored by a window reload show the current notes, unless they are hidden.
    if (!available()) {
      void this.closeAll();
    }
  }

  /** Shows the note's preview tab, reusing the one already open for it. */
  async open(id: string, title: string): Promise<void> {
    const existing = this.tabs().find((tab) => notePreviewId(tabUri(tab)?.path ?? "") === id);
    if (existing) {
      await activateTab(existing);
      return;
    }
    const uri = vscode.Uri.from({ scheme: NOTE_PREVIEW_SCHEME, path: notePreviewPath(id, title) });
    await vscode.commands.executeCommand("vscode.openWith", uri, MARKDOWN_PREVIEW_VIEW_TYPE, { preview: false });
    this.onOpened(this.description(id) ?? "");
  }

  /** The ids of the notes shown in a preview tab right now. */
  openIds(): string[] {
    return openPreviewIds(this.tabs().map((tab) => tabUri(tab)?.path ?? ""));
  }

  private checkOpen(): void {
    const ids = this.openIds();
    const key = ids.join("\n");
    if (key !== this.lastOpenKey) {
      this.lastOpenKey = key;
      this.openChanges.fire(ids);
    }
  }

  /** Tells VS Code which open previews show a note whose description changed, so they reload. */
  notesChanged(): void {
    const changed = this.tabs()
      .map((tab) => tabUri(tab))
      .filter((uri): uri is vscode.Uri => {
        const id = uri ? notePreviewId(uri.path) : undefined;
        return id !== undefined && this.files.hasChanged(id);
      });
    if (changed.length > 0) {
      this.fileChanges.fire(changed.map((uri) => ({ type: vscode.FileChangeType.Changed, uri })));
    }
  }

  /** Closes every preview tab (the notes are hidden). */
  async closeAll(): Promise<void> {
    const tabs = this.tabs();
    if (tabs.length > 0) {
      await vscode.window.tabGroups.close(tabs);
    }
  }

  dispose(): void {
    this.subscriptions.forEach((s) => s.dispose());
  }

  private tabs(): vscode.Tab[] {
    return vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tabUri(tab)?.scheme === NOTE_PREVIEW_SCHEME);
  }

  private file(uri: vscode.Uri): { text: string; mtime: number } {
    const id = notePreviewId(uri.path);
    const file = id !== undefined && this.available() ? this.files.read(id) : undefined;
    if (!file) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    return file;
  }

  // --- vscode.FileSystemProvider: read-only files, nothing else ---

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => undefined);
  }

  stat(uri: vscode.Uri): vscode.FileStat {
    const file = this.file(uri);
    return {
      type: vscode.FileType.File,
      ctime: file.mtime,
      mtime: file.mtime,
      size: Buffer.byteLength(file.text, "utf8"),
      permissions: vscode.FilePermission.Readonly,
    };
  }

  readFile(uri: vscode.Uri): Uint8Array {
    return new TextEncoder().encode(this.file(uri).text);
  }

  readDirectory(uri: vscode.Uri): [string, vscode.FileType][] {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  createDirectory(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  writeFile(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  delete(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  rename(oldUri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(oldUri);
  }
}
