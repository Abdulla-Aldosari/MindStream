/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { GuideInput, buildGuide, copyTextFor, headerText } from "./mcp/claudeGuide";

/**
 * The Claude Code guide, in an editor tab of its own. The page is drawn from
 * `buildGuide()`, which holds only a masked token; the real token stays in this
 * class. A copy button sends the id of a value, and this class puts the value
 * on the clipboard. "Show" asks for the header and is answered for the next
 * 15 seconds only. Nothing is written to any file, and there is one tab:
 * opening again shows the same tab with the new values.
 */

/** How long the shown header stays visible before the page hides it again. */
export const REVEAL_MS = 15_000;

/** What the page may send. Anything else is ignored. */
type PageMessage = { type: "ready" } | { type: "copy"; id: unknown } | { type: "reveal" };

function isPageMessage(value: unknown): value is PageMessage {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const type = (value as { type?: unknown }).type;
  return type === "ready" || type === "copy" || type === "reveal";
}

export class McpGuidePanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private input: GuideInput | undefined;

  constructor(private readonly extensionUri: vscode.Uri) {}

  /** Opens the guide, or refreshes the open one, for these values. Throws when they are not safe to show. */
  show(input: GuideInput): void {
    // Builds first: a token that is not safe must not open (or change) anything.
    const data = buildGuide(input);
    this.input = input;
    if (this.panel) {
      this.panel.reveal(undefined, false);
      void this.panel.webview.postMessage({ type: "guide", data });
      return;
    }
    const panel = vscode.window.createWebviewPanel("mindstream.mcpGuide", "Connect Claude Code", vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "media")],
      retainContextWhenHidden: false,
    });
    this.panel = panel;
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage((message: unknown) => void this.onMessage(message));
    panel.onDidDispose(() => {
      this.panel = undefined;
      // The token is not kept once the tab is closed.
      this.input = undefined;
    });
  }

  private async onMessage(message: unknown): Promise<void> {
    const panel = this.panel;
    const input = this.input;
    if (!panel || !input || !isPageMessage(message)) {
      return;
    }
    if (message.type === "ready") {
      void panel.webview.postMessage({ type: "guide", data: buildGuide(input) });
    } else if (message.type === "copy") {
      const text = copyTextFor(message.id, input);
      if (text === undefined) {
        return;
      }
      await vscode.env.clipboard.writeText(text);
      void panel.webview.postMessage({ type: "copied", id: message.id });
    } else {
      void panel.webview.postMessage({ type: "revealed", header: headerText(input.token), ms: REVEAL_MS });
    }
  }

  private html(webview: vscode.Webview): string {
    const media = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", file));
    const nonce = createNonce();
    return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${media("codicon.css")}" rel="stylesheet">
  <link href="${media("mcpGuide.css")}" rel="stylesheet">
  <title>Connect Claude Code</title>
</head>
<body>
  <main id="guide" class="guide" aria-live="polite"></main>
  <script nonce="${nonce}" src="${media("tooltip.js")}"></script>
  <script nonce="${nonce}" src="${media("mcpGuide.js")}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
  }
}

/** A fresh page script nonce from the system's random source (the page shows a token, so a guessable nonce is not acceptable). */
function createNonce(): string {
  return randomBytes(16).toString("hex");
}
