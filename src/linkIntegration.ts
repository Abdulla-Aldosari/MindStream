/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { LinkFileCauses, LinkFileRead, LinkTracker, LinkFiles, linesOf, readFault } from "./linkTracker";
import { buildLink, LineEdit, MULTI_LINE_SELECTION_CONTEXT_KEY, selectedLineRange, toRelativePath } from "./linkResolver";
import { MindStreamLink } from "./models";
import { debounce } from "./util";
import { SaveScheduler } from "./saveScheduler";

const REFRESH_DEBOUNCE_MS = 300;
/** Quiet time before pending line shifts are written, and the longest a burst may delay that write. */
const PERSIST_DELAY_MS = 3000;
const PERSIST_MAX_WAIT_MS = 20000;
/** Quiet time before a file whose linked code was edited is re-checked, and the longest typing may delay it. */
const CHECK_DELAY_MS = 1000;
const CHECK_MAX_WAIT_MS = 5000;

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

/**
 * Reads workspace files for the tracker, preferring the (possibly unsaved) open document.
 * `readLines` gives `null` for any failure, as always; `readWithCause` keeps whether the file is
 * missing or unreadable, from the real read error (`readFault`).
 */
export function createLinkFiles(root: vscode.Uri): LinkFiles & LinkFileCauses {
  const readWithCause = async (relPath: string): Promise<LinkFileRead> => {
    const uri = vscode.Uri.joinPath(root, ...relPath.split("/"));
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (open) {
      return { lines: splitLines(open.getText()) };
    }
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      return { lines: splitLines(Buffer.from(bytes).toString("utf8")) };
    } catch (err) {
      return { fault: readFault(err) };
    }
  };
  return {
    readWithCause,
    async readLines(relPath) {
      return linesOf(await readWithCause(relPath));
    },
  };
}

/**
 * Builds the link for the active editor's cursor line (or selected lines).
 * Returns undefined, after telling the user why, when it cannot be linked.
 */
export function createLinkFromActiveEditor(folder: vscode.WorkspaceFolder): MindStreamLink | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.uri.scheme !== "file") {
    void vscode.window.showWarningMessage("MindStream: open a file from your project to add a note to one of its lines.");
    return undefined;
  }
  const { selection, document } = editor;
  const { lineStart, lineEnd } = selectedLineRange(selection.start.line, selection.end.line, selection.end.character, selection.isEmpty);
  const link = buildLink(folder.uri.fsPath, document.uri.fsPath, splitLines(document.getText()), lineStart, lineEnd);
  if (!link) {
    void vscode.window.showWarningMessage("MindStream: this file is outside the open workspace folder, so a note cannot be linked to it.");
  }
  return link;
}

/**
 * Keeps `mindstream.multiLineSelection` true while the active editor's selection
 * covers several lines, so the editor menu can show "Add note to selected lines"
 * instead of "Add note to this line".
 */
export function registerSelectionContext(context: vscode.ExtensionContext): void {
  const update = (editor: vscode.TextEditor | undefined): void => {
    let multiLine = false;
    if (editor) {
      const { selection } = editor;
      const { lineStart, lineEnd } = selectedLineRange(selection.start.line, selection.end.line, selection.end.character, selection.isEmpty);
      multiLine = lineEnd > lineStart;
    }
    void vscode.commands.executeCommand("setContext", MULTI_LINE_SELECTION_CONTEXT_KEY, multiLine);
  };
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor === vscode.window.activeTextEditor) {
        update(e.textEditor);
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(update)
  );
  update(vscode.window.activeTextEditor);
}

/**
 * Wires the tracker to VS Code: live edits (with a re-check of the edited file
 * once typing stops), rename/move/delete operations, and a full re-check on
 * startup and window focus (which covers changes made outside the editor, such
 * as git or the terminal).
 */
export function registerLinkTracking(context: vscode.ExtensionContext, folder: vscode.WorkspaceFolder, tracker: LinkTracker, onChange: () => void): void {
  const root = folder.uri.fsPath;
  const notify = debounce(onChange, REFRESH_DEBOUNCE_MS);
  // Live line shifts are kept in memory and written in one batch (see LinkTracker.applyEdits).
  const persist = new SaveScheduler(() => tracker.flush(), PERSIST_DELAY_MS, PERSIST_MAX_WAIT_MS);
  // Files whose linked code was edited are re-found from their anchors once typing stops.
  const check = new SaveScheduler(
    () => {
      void tracker.checkPending().then((changed) => {
        if (changed) {
          persist.schedule();
          notify();
        }
      });
    },
    CHECK_DELAY_MS,
    CHECK_MAX_WAIT_MS
  );
  const rel = (uri: vscode.Uri): string | undefined => (uri.scheme === "file" ? toRelativePath(root, uri.fsPath) : undefined);

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => {
      const relPath = rel(e.document.uri);
      if (!relPath || e.contentChanges.length === 0) {
        return;
      }
      const edits: LineEdit[] = e.contentChanges.map((c) => ({
        startLine: c.range.start.line,
        endLine: c.range.end.line,
        addedLines: c.text.split(/\r\n|\r|\n/).length - 1,
      }));
      if (tracker.applyEdits(relPath, edits)) {
        persist.schedule();
        notify();
      }
      if (tracker.hasPendingChecks()) {
        check.schedule();
      }
    }),
    // Natural save points: the user saving the file, leaving the window, or closing VS Code.
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (rel(doc.uri)) {
        persist.flush();
      }
    }),
    {
      dispose: () => {
        check.cancel();
        persist.flush();
      },
    },
    vscode.workspace.onDidRenameFiles((e) => {
      let changed = false;
      for (const { oldUri, newUri } of e.files) {
        const from = rel(oldUri);
        const to = rel(newUri);
        if (from && to) {
          changed = tracker.applyRename(from, to) || changed;
        } else if (from) {
          // Moved out of the workspace: the old location no longer has the file.
          changed = tracker.applyDelete(from) || changed;
        }
      }
      if (changed) {
        notify();
      }
    }),
    vscode.workspace.onDidDeleteFiles((e) => {
      let changed = false;
      for (const uri of e.files) {
        const removed = rel(uri);
        if (removed) {
          changed = tracker.applyDelete(removed) || changed;
        }
      }
      if (changed) {
        notify();
      }
    }),
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) {
        void tracker.refreshAll().then((changed) => changed && notify());
      } else {
        persist.flush();
      }
    })
  );

  void tracker.refreshAll().then((changed) => changed && notify());
}
