/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { DONT_SHOW_AGAIN, MARKDOWN_CHECK_SETTING, isMarkdownCheckOn, previewWarning } from "./markdownCheck";

/**
 * Turns `mindstream.markdownCheck.warn` off where the user set it (the workspace when it is set there,
 * otherwise for the user), so one press of "Don't show again" ends every warning, in a preview and in an export.
 */
export async function turnMarkdownCheckOff(): Promise<void> {
  const configuration = vscode.workspace.getConfiguration("mindstream");
  const setting = configuration.inspect<unknown>(MARKDOWN_CHECK_SETTING);
  const inWorkspace = setting?.workspaceFolderValue !== undefined || setting?.workspaceValue !== undefined;
  await configuration.update(MARKDOWN_CHECK_SETTING, false, inWorkspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
}

/**
 * Called when a note has just opened in a Markdown preview: tells the user, with a notification that
 * never blocks, what the preview hides or changes. It reads the text once and never changes it. Nothing
 * is shown when the setting is off or the text has no problem.
 */
export function warnAboutPreview(text: string): void {
  if (!isMarkdownCheckOn(vscode.workspace.getConfiguration("mindstream").get<unknown>(MARKDOWN_CHECK_SETTING))) {
    return;
  }
  const message = previewWarning(text);
  if (message === undefined) {
    return;
  }
  void vscode.window.showWarningMessage(`MindStream: ${message}`, DONT_SHOW_AGAIN).then((choice) => {
    if (choice === DONT_SHOW_AGAIN) {
      return turnMarkdownCheckOff();
    }
    return undefined;
  });
}
