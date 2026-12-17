/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { ClientId } from "./mcp/clientList";
import { PanelInput, PanelState, REVEAL_MS, clientMessage, copyFor, listMessage, panelChanges, panelState, parsePageMessage, revealFor } from "./mcp/connectPanelLogic";
import { MCP_ENABLED_SETTING } from "./mcp/mcpControllerLogic";

/**
 * The connect panel, in an editor tab of its own: one tab, a list of the
 * clients and a page for each. The page never holds the token. A copy button
 * sends the id of a value, and this class puts the value on the clipboard,
 * reading the token at that moment (so a regenerated token is never copied
 * stale). The eye button is answered for 15 seconds only. Nothing is written to
 * any file, and the tab is not restored after a reload.
 *
 * A refresh sends only what changed since the last message (`panelChanges()`):
 * the strip and the copy buttons are updated in place, and the page is drawn
 * again only on navigation or when its address changes, so an update never
 * clears what the user selected.
 */

/** What the controller gives the panel: the values now, the two actions of the footer, and the two of a client's reply budget. */
export interface ConnectPanelHost {
  current(): PanelInput;
  copyRules(): Promise<void>;
  regenerateToken(): Promise<void>;
  /** Saves one client's budget (after a confirmation when it is above the client's own); the setting's change redraws the page. */
  setBudget(client: ClientId, value: number): Promise<void>;
  /** Removes one client's budget, leaving the other keys. */
  resetBudget(client: ClientId): Promise<void>;
}

/** What the page shows now: the list, or the page of a client. */
type View = { kind: "list" } | { kind: "client"; client: ClientId };

export class McpConnectPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private view: View = { kind: "list" };
  /** What the page was last sent, or `undefined` until it is ready (and after it is drawn from scratch). */
  private sent: PanelState | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly host: ConnectPanelHost
  ) {}

  /** Opens the panel, or moves the open one, to the list or to the page of a client. */
  show(client: ClientId | undefined): void {
    this.view = client ? { kind: "client", client } : { kind: "list" };
    if (this.panel) {
      this.panel.reveal(undefined, false);
      this.sync(true);
      return;
    }
    this.sent = undefined;
    const panel = vscode.window.createWebviewPanel("mindstream.mcpConnect", "Connect an AI agent", vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "media")],
      retainContextWhenHidden: false,
    });
    this.panel = panel;
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage((message: unknown) => void this.onMessage(message));
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.view = { kind: "list" };
      this.sent = undefined;
    });
  }

  /** Tells an open panel that the role, the token, or the setting may have changed. Sends nothing when the page already shows it. */
  refresh(): void {
    this.sync(false);
  }

  private post(message: unknown): void {
    void this.panel?.webview.postMessage(message);
  }

  /**
   * Sends the page what it does not show yet. `navigate` is true when the page
   * must change (open, back, a command naming a client): the content is sent
   * whatever changed. Before the page is ready (`sent` is `undefined` and no
   * `ready` came) nothing is sent: `ready` sends everything.
   */
  private sync(navigate: boolean): void {
    if (!this.panel || (!navigate && !this.sent)) {
      return;
    }
    const now = this.host.current();
    const next = panelState(now);
    const changes = panelChanges(this.sent, next);
    this.sent = next;
    if (changes.status) {
      this.post({ type: "status", status: next.strip, ready: next.ready });
    }
    if (navigate || changes.content) {
      this.post(this.view.kind === "client" ? clientMessage(this.view.client, now, now.budget) : listMessage(now.budget));
    }
  }

  private async onMessage(message: unknown): Promise<void> {
    const parsed = parsePageMessage(message);
    if (!this.panel || !parsed) {
      return;
    }
    switch (parsed.type) {
      case "ready":
        // A new page (first load, or a webview that was reloaded) knows nothing: send everything.
        this.sent = undefined;
        this.sync(true);
        return;
      case "open":
        this.view = { kind: "client", client: parsed.client };
        this.sync(true);
        return;
      case "back":
        this.view = { kind: "list" };
        this.sync(true);
        return;
      case "copy": {
        const text = copyFor(parsed.client, parsed.id, this.host.current());
        if (text === undefined) {
          return;
        }
        await vscode.env.clipboard.writeText(text);
        this.post({ type: "copied", id: parsed.id });
        return;
      }
      case "reveal": {
        const header = revealFor(parsed.client, this.host.current());
        if (header !== undefined) {
          this.post({ type: "revealed", header, ms: REVEAL_MS });
        }
        return;
      }
      case "copyRules":
        await this.host.copyRules();
        this.post({ type: "copied", id: "rules" });
        return;
      case "regenerate":
        // The controller refreshes the panel when the token changes; a canceled confirmation changes nothing.
        await this.host.regenerateToken();
        return;
      case "openSettings":
        await vscode.commands.executeCommand("workbench.action.openSettings", MCP_ENABLED_SETTING);
        return;
      case "setBudget":
        await this.host.setBudget(parsed.client, parsed.value);
        return;
      case "resetBudget":
        await this.host.resetBudget(parsed.client);
        return;
    }
  }

  private html(webview: vscode.Webview): string {
    const media = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", file));
    const nonce = randomBytes(16).toString("hex");
    return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${media("codicon.css")}" rel="stylesheet">
  <link href="${media("mcpConnect.css")}" rel="stylesheet">
  <title>Connect an AI agent</title>
</head>
<body>
  <main id="guide" class="guide" aria-live="polite"></main>
  <script nonce="${nonce}" src="${media("tooltip.js")}"></script>
  <script nonce="${nonce}" src="${media("mcpConnect.js")}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
  }
}
